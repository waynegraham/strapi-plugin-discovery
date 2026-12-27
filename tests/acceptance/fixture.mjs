// Synthetic paired records only. Targets are design labels, never editorial grades.
const subjects = [
  ['Qurʾān leaf', 'ورقة مصحف', 'المصاحف', 'Quran folio', 'sacred scripture', 'كتاب مقدس'],
  ['Astrolabe', 'أسطرلاب', 'الأسطرلابات', 'astrolab', 'finding star positions', 'تحديد مواقع النجوم'],
  ['Mosque lamp', 'مصباح مسجد', 'مصابيح المساجد', 'mosk lantern', 'lighting a prayer hall', 'إنارة قاعة الصلاة'],
  ['Pilgrimage map', 'خريطة حج', 'خرائط الحج', 'Hajj map', 'routes to holy sites', 'طرق المشاعر المقدسة'],
  ['Perfume bottle', 'قارورة عطر', 'قوارير العطور', 'parfume flask', 'storing fragrance', 'حفظ الروائح الطيبة'],
  ['Silver dirham', 'درهم فضي', 'الدراهم الفضية', 'dirhem', 'currency for merchants', 'نقود التجار'],
  ['Writing desk', 'مكتب للكتابة', 'مكاتب الكتّاب', 'writting table', 'furniture for scribes', 'أثاث للنساخ'],
  ['Prayer carpet', 'سجادة صلاة', 'سجادات الصلاة', 'prayer rug', 'woven devotional textile', 'نسيج للعبادة'],
  ['Qibla compass', 'بوصلة القبلة', 'بوصلات القبلة', 'Kiblah compass', 'direction of Mecca', 'تحديد اتجاه مكة'],
  ['Incense burner', 'مبخرة', 'المباخر', 'incense burnner', 'scenting rooms with smoke', 'تعطير الغرف بالدخان'],
];
const cities = [['Cairo','القاهرة'], ['Baghdad','بغداد'], ['Damascus','دمشق'], ['Fez','فاس']];
const accents = [
  ['falcons','صقور'], ['lions','أسود'], ['horses','خيول'], ['palm trees','نخيل'],
  ['roses','ورود'], ['lilies','زنابق'], ['tulips','توليب'], ['cypresses','سرو'],
  ['ships','سفن'], ['mountains','جبال'], ['rivers','أنهار'], ['islands','جزر'],
  ['peacocks','طواويس'], ['gazelles','غزلان'], ['camels','جمال'], ['fish','أسماك'],
  ['arches','أقواس'], ['domes','قباب'], ['towers','أبراج'], ['fountains','نوافير'],
  ['gardens','حدائق'], ['clouds','غيوم'], ['stars','نجوم'],
];

export function fixture() {
  const works = [], queries = [];
  for (const [i, [en, ar, plural, spelling, themeEn, themeAr]] of subjects.entries()) {
    for (const [j, [city, place]] of cities.entries()) {
      const family = 'f' + (i * 4 + j + 1);
      const split = j === i % 4 ? 'blind' : 'dev';
      const direction = j % 2 ? 'en-ar' : 'ar-en';
      function add(titleEn, titleAr) {
        const iabCode = 'D24-' + String(works.length + 1).padStart(4, '0');
        works.push({ iabCode, titleEn, titleAr, reviewNotes: 'PRIVATE' });
        return iabCode;
      }
      const target = add(en + ' from ' + city, ar + ' من ' + place);
      const other = direction === 'ar-en' ? add(en + ' with a moon, ' + city, null)
        : add(null, ar + ' مع قمر، ' + place);
      for (const [motif, pattern] of accents)
        add(en + ' with ' + motif + ', ' + city, ar + ' مع نقوش ' + pattern + '، ' + place);
      function ask(task, query, language, expected = target) {
        queries.push({ id: family + '-' + task, family, split, task, language, query, expected,
          ...(task === 'cross' && { direction }) });
      }
      ask('known', target.toLowerCase(), 'en');
      ask('morphology', plural + ' في ' + place, 'ar');
      ask('spelling', spelling + ' ' + city, 'en');
      ask('mixed', ar + ' ' + city, 'mixed');
      if (direction === 'ar-en') ask('cross', ar + ' مع قمر ' + place, 'ar', other);
      else ask('cross', en + ' with moon ' + city, 'en', other);
      if (i % 2) ask('thematic', themeEn + ' ' + city, 'en');
      else ask('thematic', themeAr + ' ' + place, 'ar');
    }
  }
  return { corpusVersion: 'd24-synthetic-v1', querySetVersion: 'd24-targets-v1', works, queries };
}
