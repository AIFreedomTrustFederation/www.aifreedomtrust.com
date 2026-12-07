#!/usr/bin/env bash
# Read-only Cloudflare commissioning evidence. No GitHub/Cloudflare writes.
set +x
set -euo pipefail
umask 077
exec python - "$@" 3<&0 <<'PY'
import argparse, datetime, json, os, pathlib, re, stat, sys, tempfile, termios, urllib.request, urllib.error
ACCOUNT='3f55422f6f8c7dd8b74c8d938597dade'
WORKER='aift-federation-verifier'
DB='0812b1ae-1b1e-49c2-beae-ce01c37dccb7'
BASE='/accounts/'+ACCOUNT
SCRIPT=BASE+'/workers/scripts/'+WORKER
UUID=re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\Z')
HEX=re.compile(r'[0-9a-f]{40}\Z')
HEALTH='https://aift-federation-verifier.aifreedomtrust.workers.dev/health'
class Blocked(Exception): pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs): return None


def need(ok, message):
    if not ok: raise Blocked(message)


def utc(): return datetime.datetime.now(datetime.timezone.utc).isoformat()


def active_version(data):
    deployments = data.get('deployments', [])
    need(isinstance(deployments, list) and deployments, 'No active deployment returned.')
    versions = deployments[0].get('versions', [])
    need(len(versions) == 1 and versions[0].get('percentage') == 100, 'Traffic is split or active version is unclear; review recovery manually.')
    value = versions[0].get('version_id', '')
    need(isinstance(value, str) and UUID.fullmatch(value), 'Active Worker version UUID is invalid.')
    return value


def unique_binding(bindings, name):
    items = [b for b in bindings if b.get('name') == name]
    need(len(items) <= 1, f'Duplicate binding: {name}')
    return items[0] if items else {}


def validate_cloud_token(token):
    # Never transmit a recognizable GitHub credential to Cloudflare.
    need(not token.lower().startswith(('github_pat_', 'ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_')),
         'This is a GitHub credential, not a Cloudflare API token. Copy the Cloudflare token instead.')
    need(re.fullmatch(r'[A-Za-z0-9_-]{20,512}', token) is not None,
         'Cloudflare token missing or malformed. Copy only the actual token, not a label or command.')
    return token


opener=urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
def safe_api_codes(obj):
    # Never display server messages, headers, response bodies, or credentials.
    if not isinstance(obj, dict): return []
    errors = obj.get('errors', [])
    if not isinstance(errors, list): return []
    return [e['code'] for e in errors[:10] if isinstance(e, dict)
            and type(e.get('code')) is int and 0 <= e['code'] <= 999999999]


def fetch_json(url, token=None, *, label='public Worker health'):
    headers = {'Accept':'application/json','User-Agent':'AIFT-commission/1'}
    if token: headers['Authorization'] = 'Bearer '+token
    try:
        with opener.open(urllib.request.Request(url, headers=headers, method='GET'), timeout=25) as response:
            body = response.read(4*1024*1024+1)
        need(len(body)<=4*1024*1024,'API response exceeds limit.')
        return json.loads(body)
    except urllib.error.HTTPError as e:
        try: codes = safe_api_codes(json.loads(e.read(65536)))
        except (ValueError, OSError): codes = []
        finally: e.close()
        detail = ', '.join(map(str, codes)) if codes else 'unavailable'
        raise Blocked(f'{label}: HTTP {e.code}; API error codes: {detail}. Response withheld.') from None
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise Blocked(f'{label}: HTTPS request or JSON decoding failed.') from None


def cf(path, token, full=False):
    # All paths here are fixed service endpoints or validated UUIDs, never user tokens.
    label = 'Cloudflare GET '+path
    print('CHECK: '+label, flush=True)
    obj = fetch_json('https://api.cloudflare.com/client/v4'+path, token, label=label)
    need(isinstance(obj, dict), label+': unexpected response shape.')
    need(obj.get('success') is True, label+': API error codes: '+str(safe_api_codes(obj)))
    return obj if full else obj['result']


def terminal_input(prompt, *, hidden=False):
    # fd 3 retains the invoking shell's stdin before Python reads the heredoc.
    fd = None
    old = None
    try:
        if os.isatty(3):
            fd = os.dup(3)
        else:
            fd = os.open('/dev/tty', os.O_RDONLY | os.O_NOCTTY)
        if not os.isatty(fd):
            raise OSError('not a terminal')
        old = termios.tcgetattr(fd)
        if hidden:
            attrs = termios.tcgetattr(fd)
            attrs[3] &= ~termios.ECHO
            termios.tcsetattr(fd, termios.TCSAFLUSH, attrs)
        print(prompt, end='', file=sys.stderr, flush=True)
        with os.fdopen(os.dup(fd), 'r', encoding='utf-8') as inp:
            value = inp.readline(4097)
        if not value or len(value) > 4096:
            raise EOFError('missing or excessive input')
        return value.rstrip('\r\n')
    finally:
        if fd is not None:
            try:
                if hidden and old is not None:
                    termios.tcsetattr(fd, termios.TCSANOW, old)
            finally:
                os.close(fd)
                if hidden and old is not None:
                    print(file=sys.stderr, flush=True)


def read_token_file(path):
    fd = os.open(path.expanduser(), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as f:
        st = os.fstat(f.fileno())
        need(stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and not st.st_mode & 0o077 and 0 < st.st_size <= 4096,
             'Token file must be a regular owner-private file (chmod 600); do not use shared Downloads.')
        raw = f.read(4097)
    need(len(raw) <= 4096, 'Token file exceeds limit.')
    try:
        return raw.decode('ascii').strip()
    except UnicodeError:
        raise Blocked('Token file is not an ASCII token.') from None


def manual_token():
    try:
        token = terminal_input('Cloudflare API token (hidden; long-press Termux and choose Paste, then Enter): ', hidden=True).strip()
    except (OSError, termios.error, EOFError, UnicodeError):
        raise Blocked('Hidden terminal input unavailable. Use --token-file or an existing environment token.') from None
    return validate_cloud_token(token)


def health():
    obj = fetch_json(HEALTH)
    need(obj.get('status')=='ok' and obj.get('service')==WORKER,'Worker health response did not identify a healthy verifier.')
    commit = obj.get('sourceCommit','')
    need(isinstance(commit,str) and HEX.fullmatch(commit),'Worker reported no valid source commit.')
    return commit



def tag_summary(obj):
    tag=obj.get('migration_tag') if isinstance(obj,dict) else None
    if tag is None: return {'status':'absent'}
    if tag=='': return {'status':'empty'}
    if isinstance(tag,str) and re.fullmatch(r'[A-Za-z0-9_.-]{1,64}',tag) and not tag.lower().startswith(('cfut_','cfat_','github_pat_','ghp_','gho_')):
        return {'status':'reported','tag':tag}
    return {'status':'present_unrecognized'}

def export_summary(obj):
    entries=obj.get('exports') if isinstance(obj,dict) else None
    if not isinstance(entries,dict): return {'reported':False}
    entry=entries.get('VerifierReceipt')
    result={'reported':True,'entry_count':len(entries),'VerifierReceipt':None}
    if isinstance(entry,dict):
        result['VerifierReceipt']={k:entry.get(k) if entry.get(k) in allowed else 'unrecognized' for k,allowed in {
            'type':('durable-object','worker'), 'storage':('sqlite','legacy-kv',None),
            'state':('created','expecting-transfer','deleted','renamed','transferred',None)}.items()}
        result['VerifierReceipt']['container_present']=bool(entry.get('container'))
    result['other_durable_object_exports']=sum(1 for k,v in entries.items() if k!='VerifierReceipt' and isinstance(v,dict) and v.get('type')=='durable-object')
    return result

def classify(tags,exports):
    known={t['tag'] for t in tags if t.get('status')=='reported'}
    live=any(e.get('VerifierReceipt') and e['VerifierReceipt']['type']=='durable-object' and e['VerifierReceipt']['storage']=='sqlite' and e['VerifierReceipt']['state'] in (None,'created') for e in exports)
    if len(known)>1: return 'conflicting_reported_tags'
    if known: return 'reported_legacy_tag:'+next(iter(known))
    if any(t.get('status')=='present_unrecognized' for t in tags): return 'unrecognized_tag'
    if live: return 'sqlite_export_reported_without_tag_requires_lifecycle_review'
    return 'migration_history_unconfirmed'

def binding_summary(settings):
    bindings=settings.get('bindings',[])
    need(isinstance(bindings,list),'Unexpected bindings schema.')
    report={}
    kinds={'secret_text','plain_text','json','durable_object_namespace','d1','kv_namespace','r2_bucket','service'}
    for name in ('VERIFIER','DB','EVIDENCE_READ_TOKEN','EVIDENCE_WRITE_TOKEN','OIDC_POLICY_JSON','GITHUB_READ_TOKEN'):
        matches=[b for b in bindings if isinstance(b,dict) and b.get('name')==name]
        item={'count':len(matches)}
        if len(matches)==1:
            b=matches[0]; item['type']=b.get('type') if b.get('type') in kinds else 'unrecognized'
            if name=='VERIFIER':
                item['class_matches']=b.get('class_name')=='VerifierReceipt'
                item['script_matches_or_local']=b.get('script_name') in (None,'',WORKER)
                ns=b.get('namespace_id')
                item['namespace_id']=ns if isinstance(ns,str) and re.fullmatch(r'[0-9a-f]{32}',ns) else None
            if name=='DB': item['database_matches']=(b.get('database_id') or b.get('id'))==DB
        report[name]=item
    report['other_resource_binding_count']=sum(1 for b in bindings if isinstance(b,dict) and b.get('name') not in report and b.get('type') not in ('plain_text','json','secret_text'))
    return report

def namespaces(token):
    matches=[]
    for page in range(1,21):
        data=cf(BASE+f'/workers/durable_objects/namespaces?page={page}&per_page=100',token,True)
        rows=data.get('result',[])
        need(isinstance(rows,list),'Unexpected namespace listing.')
        for row in rows:
            if isinstance(row,dict) and row.get('script')==WORKER and row.get('class')=='VerifierReceipt':
                ident=row.get('id'); matches.append({'id':ident if isinstance(ident,str) and re.fullmatch(r'[0-9a-f]{32}',ident) else None,'use_sqlite':row.get('use_sqlite') is True})
        total=data.get('result_info',{}).get('total_pages')
        if (type(total) is int and page>=total) or len(rows)<100: return matches
    raise Blocked('Namespace listing exceeded bounded pagination.')

parser=argparse.ArgumentParser(description='Read-only Cloudflare commissioning audit; never deploys or changes credentials.')
parser.add_argument('--token-file',type=pathlib.Path)
parser.add_argument('--self-test',action='store_true')
args=parser.parse_args()
if args.self_test:
    assert classify([tag_summary({}),tag_summary({'migration_tag':'v1'})],[])=='reported_legacy_tag:v1'
    assert classify([tag_summary({'migration_tag':'v1'}),tag_summary({'migration_tag':'v2'})],[])=='conflicting_reported_tags'
    e=export_summary({'exports':{'VerifierReceipt':{'type':'durable-object','storage':'sqlite','state':'created'}}})
    assert classify([tag_summary({})],[e])=='sqlite_export_reported_without_tag_requires_lifecycle_review'
    assert classify([tag_summary({})],[])=='migration_history_unconfirmed'
    assert classify([tag_summary({'migration_tag':'cfut_TESTSECRET'})],[])=='unrecognized_tag'
    assert 'TESTSECRET' not in json.dumps(binding_summary({'bindings':[{'name':'EVIDENCE_READ_TOKEN','type':'secret_text','text':'TESTSECRET'}]}))
    assert binding_summary({'bindings':[{'name':'VERIFIER','type':'durable_object_namespace'},{'name':'VERIFIER','type':'durable_object_namespace'}]})['VERIFIER']['count']==2
    print('PASS: 7 offline classification and redaction assertions'); sys.exit(0)
report={'started_at':utc(),'mode':'read_only','worker':WORKER,'checks':{},'errors':{},'deployment_performed':False}
root=pathlib.Path(tempfile.mkdtemp(prefix='aift-cloud-audit-',dir=pathlib.Path.home()))
path=root/'report.json'
def save():
    tmp=root/'report.tmp'; tmp.write_text(json.dumps(report,indent=2)+'\n'); tmp.chmod(0o600); tmp.replace(path)
def step(name,fn):
    try:
        result=fn(); report['checks'][name]=result; print(name+': '+json.dumps(result,sort_keys=True),flush=True); save(); return result
    except (Blocked,OSError,KeyError,TypeError,ValueError) as e:
        report['errors'][name]=str(e) if isinstance(e,Blocked) else type(e).__name__; print('BLOCKED '+name+': '+report['errors'][name],flush=True); save(); return None

def token_input():
    if args.token_file: return validate_cloud_token(read_token_file(args.token_file))
    env=os.environ.get('VERIFIER_CLOUDFLARE_DEPLOY_TOKEN') or os.environ.get('CLOUDFLARE_API_TOKEN')
    if env: return validate_cloud_token(env)
    private=pathlib.Path.home()/'.config/aift/cloudflare-deploy.token'
    if private.exists() or private.is_symlink(): return validate_cloud_token(read_token_file(private))
    return manual_token()

def version_data(token,version):
    v=cf(SCRIPT+'/versions/'+version,token); need(v.get('id')==version,'Version ID mismatch.')
    runtime=v.get('resources',{}).get('script_runtime',{})
    return {'version_id':version,'version_tag':tag_summary(runtime),'version_top_tag':tag_summary(v),'runtime_exports':export_summary(runtime),'version_exports':export_summary(v)}

def script_data(token):
    rows=cf(BASE+'/workers/scripts',token); need(isinstance(rows,list),'Unexpected script list.')
    matches=[r for r in rows if isinstance(r,dict) and r.get('id')==WORKER]; need(len(matches)==1,'Expected unique script.')
    s=matches[0]; return {'migration_tag':tag_summary(s),'exports':export_summary(s)}

def settings_data(token):
    s=cf(SCRIPT+'/settings',token); need(isinstance(s,dict),'Unexpected settings.')
    return {'migration_tag':tag_summary(s),'exports':export_summary(s),'bindings':binding_summary(s)}

def database_data(token):
    d=cf(BASE+'/d1/database/'+DB,token); return {'expected_id_matches':d.get('uuid')==DB,'expected_name_matches':d.get('name')=='aift-verification-receipts'}

def schedule_data(token):
    s=cf(SCRIPT+'/schedules',token); rows=s.get('schedules',[]) if isinstance(s,dict) else s
    need(isinstance(rows,list),'Unexpected schedule response.')
    return {'count':len(rows),'expected_hourly_only':len(rows)==1 and rows[0].get('cron')=='0 * * * *'}

try:
    token=token_input()
    endpoint=BASE+'/tokens/verify' if token.startswith('cfat_') else '/user/tokens/verify'
    result=cf(endpoint,token); need(isinstance(result,dict) and result.get('status')=='active','Token not active.')
    print('PASS: Cloudflare token active',flush=True)
    report['checks']['token_active']=True; save()
    recovery=step('active_recovery_version',lambda:active_version(cf(SCRIPT+'/deployments',token)))
    v=step('active_version_metadata',lambda:version_data(token,recovery)) if recovery else None
    s=step('script_metadata',lambda:script_data(token))
    settings=step('script_settings',lambda:settings_data(token))
    ns=step('existing_namespaces',lambda:namespaces(token))
    step('existing_D1_database',lambda:database_data(token))
    step('scheduled_trigger_configuration',lambda:schedule_data(token))
    step('reported_live_source',health)
    end=step('active_version_recheck',lambda:active_version(cf(SCRIPT+'/deployments',token)))
    tags=[]; exports=[]
    if v: tags.extend([v['version_tag'],v['version_top_tag']]); exports.extend([v['runtime_exports'],v['version_exports']])
    for obj in (s,settings):
        if obj: tags.append(obj['migration_tag']); exports.append(obj['exports'])
    report['lifecycle_assessment']=classify(tags,exports)
    report['active_version_unchanged']=bool(recovery and recovery==end)
    report['namespace_binding_consistent']=None
    if settings and ns is not None:
        b=settings['bindings']['VERIFIER']; expected=ns[0] if len(ns)==1 else None
        report['namespace_binding_consistent']=bool(expected and expected['id'] and expected['use_sqlite'] and b.get('count')==1 and b.get('type')=='durable_object_namespace' and b.get('script_matches_or_local') and (b.get('class_matches') or b.get('namespace_id')==expected['id']) and (not b.get('namespace_id') or b['namespace_id']==expected['id']))
    print('Lifecycle assessment: '+report['lifecycle_assessment'],flush=True)
    print('Namespace/binding consistent: '+str(report['namespace_binding_consistent']),flush=True)
    print('READ ONLY: No deployment, no migration, no secret writes.',flush=True)
    sys.exit(3 if report['errors'] or not report['active_version_unchanged'] else 0)
except (Blocked,OSError,EOFError,ValueError,KeyboardInterrupt) as e:
    report['errors']['fatal']=str(e) if isinstance(e,Blocked) else type(e).__name__
    print('BLOCKED: '+report['errors']['fatal'],file=sys.stderr); sys.exit(1)
finally:
    report['finished_at']=utc(); save(); print('Non-secret evidence report: '+str(path))

PY
