"""Run python import-issues.py OWNER/REPO to preview. Append --apply to file."""
import argparse,json,pathlib,re,subprocess
def gh(*args):
    return subprocess.check_output(['gh',*args],text=True).strip()
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('repo')
parser.add_argument('--apply',action='store_true')
args=parser.parse_args()
if not re.fullmatch(r'[\w.-]+/[\w.-]+',args.repo):parser.error('Expected OWNER/REPO')
issues=json.loads(pathlib.Path(__file__).with_name('issues.json').read_text(encoding='utf-8'))
existing=set()
if args.apply:
    existing=set(gh('api','--paginate',f'repos/{args.repo}/issues?state=all&per_page=100','--jq','.[] | select(.pull_request == null) | .title').splitlines())
for item in issues:
    title=item['title']
    if any(t.startswith(title.split(']', 1)[0] + ']') for t in existing):
        print('Check existing ID, skipped',title)
    elif args.apply:
        print(gh('issue','create','--repo',args.repo,'--title',title,'--body',item['body']))
    else: print('Preview',args.repo,title)
