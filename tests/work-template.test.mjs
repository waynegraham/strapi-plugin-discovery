import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from 'strapi-plugin-discovery/strapi-server';
import fixture from './fixtures/work.public.json' with { type: 'json' };

const { template } = plugin.services.workMapping();
const prefix = 'discovery-pilot';

test('language options keep D05 defaults stable and only allow bounded keyword markers', () => {
  const defaults = { normalizeArabic: true, foldAccents: true, protected: { ar: [], en: [] } };
  const fingerprint = options => template(prefix, options).body._meta.mappingHash;
  assert.equal(fingerprint(), fingerprint(defaults));
  const terms = en => ({ ...defaults, protected: { ar: ['الكتب'], en } });
  assert.equal(fingerprint(terms(['Books', 'Keys'])), fingerprint(terms(['keys', 'books'])));
  for (const options of [terms([]), { ...defaults, normalizeArabic: false }, { ...defaults, foldAccents: false }])
    assert.notEqual(fingerprint(options), fingerprint());
  for (const invalid of [terms(['A', 'a']), terms(['two words']), terms(['*']), terms(['a'.repeat(65)]),
    terms(Array.from({ length: 101 }, (_, i) => 'a' + i)), { ...defaults, filter: [] }, { ...defaults, foldAccents: 1 }])
    assert.throws(() => template(prefix, invalid));
});

test('versioned template is deterministic, create-only and bound to a Discovery namespace', () => {
  const request = template(prefix);
  assert.equal(request.name, 'discovery-pilot-works-v1');
  assert.equal(request.create, true);
  assert.deepEqual(request.body.index_patterns, ['discovery-pilot-works-v1-*']);
  assert.equal(request.body.version, 1);
  // Review the analyzer fixtures and bump the schema version before replacing this pin.
  assert.deepEqual(request.body._meta, {
    version: 1, mappingHash: '04a411c61ddd64320394c0d708353a29fef128e05b7d3a3f891de57afa8bb10d',
  });
  assert.deepEqual(request.body.template.mappings._meta, request.body._meta);
  assert.deepEqual(template('discovery-second').body.template, request.body.template);
  request.body.template.settings.analysis.analyzer.ar_normalized.filter.push('unexpected');
  assert.ok(!template(prefix).body.template.settings.analysis.analyzer.ar_normalized.filter.includes('unexpected'));
  for (const unsafe of [undefined, 0, 'almadar-search', '*', 'discovery-', 'discovery-all,*',
    'discovery-../x', 'discovery-write*', 'discovery-Upper', 'discovery-' + 'a'.repeat(90)])
    assert.throws(() => template(unsafe), /namespace/);
});

test('strict mapping covers the public projection without indexing staff fields', () => {
  const { mappings } = template(prefix).body.template;
  assert.equal(mappings.dynamic, 'strict');
  assert.deepEqual(Object.keys(mappings.properties).sort(), Object.keys(fixture._source).sort());
  const { properties } = mappings;
  for (const [key, field] of Object.entries(properties)) {
    if (key.endsWith('Ids') || ['documentId', 'identifier', 'availableLocales'].includes(key))
      assert.equal(field.type, 'keyword');
  }
  assert.equal(properties.identifier.fields.normalized.normalizer, 'code');
  for (const year of [properties.dateStart, properties.dateEnd])
    assert.deepEqual(year, { type: 'integer', coerce: false });
  assert.equal(properties.authorities.type, 'nested');
  assert.equal(properties.authorities.dynamic, 'strict');
  assert.equal(properties.authorities.properties.kind.type, 'keyword');
  assert.equal(properties.authorities.properties.documentId.type, 'keyword');
});

test('only titles and descriptions have optional stemmed variants, names stay unstemmed', () => {
  const fields = template(prefix).body.template.mappings.properties;
  const labels = fields.authorities.properties.label;
  for (const group of [fields.title, fields.description, labels]) {
    assert.equal(group.dynamic, 'strict');
    for (const locale of ['ar', 'en']) {
      const field = group.properties[locale];
      assert.equal(field.analyzer, locale + '_normalized');
      assert.equal(field.fields.exact.type, 'keyword');
      assert.equal(field.fields.folded?.analyzer, locale === 'en' ? 'en_folded' : undefined);
      assert.equal(field.fields.stemmed?.analyzer, group === labels ? undefined : locale + '_stemmed');
    }
  }
});
