#!/usr/bin/env bash
# AIFT protected commissioning, no local Cloudflare mutations.
set +x
set -euo pipefail
umask 077
command -v python >/dev/null || { echo 'Python is required (already installed by the updater).' >&2; exit 1; }
exec python - "$@" 3<&0 <<'PY'
import argparse, datetime, fcntl, getpass, json, os, pathlib, re, shutil, stat, subprocess, sys, tempfile, time, warnings
import urllib.request, urllib.error
import termios

REPO = 'AIFreedomTrustFederation/www.aifreedomtrust.com'
SHA = 'adf8135082d0a13c2870929b36be1755f6b1dd50'
WORKFLOW = '443971768'
ENV = 'federation-verifier-production'
ACCOUNT = '3f55422f6f8c7dd8b74c8d938597dade'
WORKER = 'aift-federation-verifier'
DB = '0812b1ae-1b1e-49c2-beae-ce01c37dccb7'
HEALTH = 'https://aift-federation-verifier.aifreedomtrust.workers.dev/health'
SECRET = 'VERIFIER_CLOUDFLARE_DEPLOY_TOKEN'
UUID = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\Z')
HEX = re.compile(r'[0-9a-f]{40}\Z')
BASE = f'/accounts/{ACCOUNT}'
SCRIPT = f'{BASE}/workers/scripts/{WORKER}'
class Blocked(Exception): pass
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs): return None
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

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

def check_binding(b, name, kind):
    need(b.get('type') == kind, f'Binding {name} is missing or has unexpected type.')

def validate_cloud_token(token):
    # Never transmit a recognizable GitHub credential to Cloudflare.
    need(not token.lower().startswith(('github_pat_', 'ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_')),
         'This is a GitHub credential, not a Cloudflare API token. Copy the Cloudflare token instead.')
    need(re.fullmatch(r'[A-Za-z0-9_-]{20,512}', token) is not None,
         'Cloudflare token missing or malformed. Copy only the actual token, not a label or command.')
    return token

parser = argparse.ArgumentParser(description='Read-only diagnostics by default. Use --deploy for explicit production commissioning; existing runs resume automatically.')
modes = parser.add_mutually_exclusive_group()
modes.add_argument('--preflight', action='store_true', help='Read-only checks; do not provision or dispatch.')
modes.add_argument('--resume', action='store_true', help='Inspect/follow an existing dispatch only; never submit a new one.')
modes.add_argument('--deploy', action='store_true', help='Explicitly enable production commissioning after successful preflight and interactive approval.')
parser.add_argument('--watch-seconds', type=int, default=300, help='Maximum seconds to follow a deployment; rerun to resume (0 to 1800).')
credentials = parser.add_mutually_exclusive_group()
credentials.add_argument('--token-file', type=pathlib.Path, help='Existing owner-private Cloudflare API token file (not a PEM or JSON file).')
credentials.add_argument('--clipboard', action='store_true', help='Read the current Android clipboard only after explicit confirmation; retry or switch input on failure.')
credentials.add_argument('--manual-token', action='store_true', help='Skip clipboard and enter a token in the hidden terminal prompt.')
parser.add_argument('--provision-secret', action='store_true', help='Compatibility flag: missing deployment secret is provisioned after explicit approval; existing secrets are preserved.')
parser.add_argument('--retry-failed', action='store_true', help='With --deploy, allow a new run after a failed/cancelled dispatch, after review.')
parser.add_argument('--diagnostic-self-test', action='store_true', help='Offline HTTP error sanitization and credential endpoint tests.')
parser.add_argument('--self-test', action='store_true', help='Run offline parser checks only.')
parser.add_argument('--credential-self-test', action='store_true', help='Run offline credential validation checks; no clipboard, network or changes.')
args = parser.parse_args()
if not 0 <= args.watch_seconds <= 1800: parser.error('--watch-seconds must be 0 to 1800')
args.deploy = bool(args.deploy)
if not (args.deploy or args.resume): args.preflight = True
if args.self_test:
    v = '12345678-1234-1234-1234-123456789abc'
    assert active_version({'deployments':[{'versions':[{'version_id':v,'percentage':100}]}]}) == v
    for invalid in ({}, {'deployments':[{'versions':[{'version_id':v,'percentage':50}]}]}, {'deployments':[{'versions':[{'version_id':'bad','percentage':100}]}]}):
        try: active_version(invalid)
        except Blocked: pass
        else: raise RuntimeError('Negative active-version test failed')
    assert unique_binding([{'name':'DB','type':'d1'}], 'DB')['type'] == 'd1'
    try: unique_binding([{'name':'DB'},{'name':'DB'}], 'DB')
    except Blocked: pass
    else: raise RuntimeError('Duplicate binding test failed')
    print('PASS: offline active-version and binding parser checks'); sys.exit(0)

if args.credential_self_test:
    assert validate_cloud_token('A' * 40) == 'A' * 40
    for invalid in ('', 'Cloudflare API token (hidden)', 'github_pat_' + 'A' * 70, 'ghp_' + 'A' * 36, 'gho_' + 'A' * 36, 'A' * 40 + '\nB'):
        try: validate_cloud_token(invalid)
        except Blocked: pass
        else: raise RuntimeError('Invalid credential accepted')
    print('PASS: offline credential validation and GitHub-token rejection'); sys.exit(0)

report = {'started_at':utc(), 'repository':REPO, 'approved_candidate':SHA, 'mode':'deploy' if args.deploy else ('resume' if args.resume else 'preflight'), 'checks':{}, 'mutations':[], 'operational_acceptance':False}
root = pathlib.Path(tempfile.mkdtemp(prefix='aift-commission-', dir=pathlib.Path.home()))
path = root / 'report.json'
def save():
    tmp = root / 'report.tmp'
    tmp.write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8'); tmp.chmod(0o600); tmp.replace(path)
def record(name, value=True):
    report['checks'][name] = value; save(); print(f'PASS: {name}', flush=True)

def gh(*arguments, data=None, timeout=90):
    # Never allow a Cloudflare token to leak into child environment or arguments.
    env = os.environ.copy(); env.pop('CLOUDFLARE_API_TOKEN',None); env.pop('VERIFIER_CLOUDFLARE_DEPLOY_TOKEN',None)
    env.update(GH_HOST='github.com', GH_PROMPT_DISABLED='1', GH_NO_UPDATE_NOTIFIER='1', GH_PAGER='cat')
    env.pop('GH_DEBUG',None)
    p = subprocess.run(['gh', *arguments], input=data, text=True, capture_output=True, timeout=timeout, env=env)
    if p.returncode: raise Blocked(f'GitHub CLI {arguments[0]} failed (exit {p.returncode}); inspect access/settings. Output withheld to protect credentials.')
    return p.stdout

def api(endpoint): return json.loads(gh('api','--hostname','github.com',endpoint))
def repo_api(suffix): return api(f'repos/{REPO}/{suffix}')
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

def verify_cloud_token(token):
    # Modern user and account tokens have separate verification endpoints.
    endpoint = BASE+'/tokens/verify' if token.startswith('cfat_') else '/user/tokens/verify'
    result = cf(endpoint, token)
    need(isinstance(result, dict) and result.get('status') == 'active',
         'Cloudflare token is not confirmed active.')
    record('Cloudflare token active', True)
    return token

def health():
    obj = fetch_json(HEALTH)
    need(obj.get('status')=='ok' and obj.get('service')==WORKER,'Worker health response did not identify a healthy verifier.')
    commit = obj.get('sourceCommit','')
    need(isinstance(commit,str) and HEX.fullmatch(commit),'Worker reported no valid source commit.')
    return commit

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

def clipboard_token():
    cmd = shutil.which('termux-clipboard-get')
    need(cmd is not None, 'Android clipboard command unavailable; choose MANUAL or use --token-file.')
    env = os.environ.copy()
    for key in ('CLOUDFLARE_API_TOKEN', 'VERIFIER_CLOUDFLARE_DEPLOY_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GH_DEBUG'):
        env.pop(key, None)
    try:
        p = subprocess.run([cmd], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, timeout=15, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise Blocked('Android clipboard read failed or timed out.') from None
    need(p.returncode == 0, 'Android clipboard helper returned an error.')
    need(0 < len(p.stdout) <= 4096, 'Clipboard empty or too large. Keep Termux in the foreground.')
    try:
        token = validate_cloud_token(p.stdout.decode('ascii').strip())
    except UnicodeError:
        raise Blocked('Clipboard is not an ASCII API token.') from None
    print('Clipboard token received without displaying or saving it. Cloudflare access is checked next.', flush=True)
    return token

def open_dashboard():
    launch = shutil.which('termux-open-url')
    if launch:
        env = {k:v for k,v in os.environ.items() if k not in ('CLOUDFLARE_API_TOKEN','VERIFIER_CLOUDFLARE_DEPLOY_TOKEN','GH_TOKEN','GITHUB_TOKEN','GH_ENTERPRISE_TOKEN','GITHUB_ENTERPRISE_TOKEN','GH_DEBUG')}
        try:
            subprocess.run([launch,'https://dash.cloudflare.com/profile/api-tokens'], env=env,
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        except (OSError, subprocess.TimeoutExpired):
            pass
    print('Dashboard: https://dash.cloudflare.com/profile/api-tokens', flush=True)

def interactive_token(initial=None):
    print('Copy the actual token VALUE from Cloudflare (not the name). Existing token values may not be viewable again.', flush=True)
    print('Do not copy commands or COPY itself after copying the token.', flush=True)
    for _ in range(12):
        try:
            choice = initial or terminal_input('Choose COPY, MANUAL, OPEN or QUIT (input hidden): ', hidden=True).strip().upper()
            initial = None
        except (OSError, termios.error, EOFError, UnicodeError):
            raise Blocked('Interactive input unavailable. Use --token-file or an existing environment token.') from None
        if choice == 'QUIT':
            raise Blocked('Credential entry cancelled; no deployment authorized.')
        if choice == 'OPEN':
            open_dashboard()
            continue
        try:
            if choice == 'COPY': return verify_cloud_token(clipboard_token())
            if choice == 'MANUAL': return verify_cloud_token(manual_token())
            print('Choose COPY, MANUAL, OPEN or QUIT.', flush=True)
        except Blocked as exc:
            print('Credential not accepted: '+str(exc), file=sys.stderr, flush=True)
            print('You may try again without repeating preflight. No token content was printed.', flush=True)
    raise Blocked('Credential retry limit reached. No deployment authorized.')

def get_token():
    if args.token_file:
        return verify_cloud_token(validate_cloud_token(read_token_file(args.token_file)))
    if args.manual_token:
        return interactive_token('MANUAL')
    if args.clipboard:
        return interactive_token()
    token = os.environ.get('VERIFIER_CLOUDFLARE_DEPLOY_TOKEN') or os.environ.get('CLOUDFLARE_API_TOKEN') or ''
    if token:
        return verify_cloud_token(validate_cloud_token(token))
    private = pathlib.Path.home() / '.config/aift/cloudflare-deploy.token'
    if private.exists() or private.is_symlink():
        token = read_token_file(private)
        print('Using existing owner-private AIFT credential file.', flush=True)
        return verify_cloud_token(validate_cloud_token(token))
    return interactive_token('MANUAL')

def ask(prompt, expected):
    try:
        answer = terminal_input(prompt+'\nType '+expected+' to continue (input hidden): ', hidden=True).strip()
    except (OSError, termios.error, EOFError, UnicodeError):
        raise Blocked('Interactive terminal confirmation is required.') from None
    need(answer==expected,'Operator confirmation not granted.')

def check_main():
    current=repo_api('branches/main')['commit']['sha']
    need(current==SHA, f'Main changed to {current}; this commissioning script is pinned to {SHA}. Obtain a reviewed update; no deployment attempted.')
    return current

def existing_runs():
    data=repo_api(f'actions/workflows/{WORKFLOW}/runs?head_sha={SHA}&event=workflow_dispatch&per_page=100')
    need(data.get('total_count',0)<=100,'Too many existing dispatch runs; review manually.')
    return [r for r in data.get('workflow_runs',[]) if r.get('head_sha')==SHA and r.get('head_branch')=='main']

def check_ci():
    for run,name in [('47797560064','Federation verifier review tests'),('47798475634','Portal Validation'),('47798475812','Cloudflare Pages release'),('47799557506','Production watch')]:
        x=repo_api('actions/runs/'+run)
        need(x.get('head_sha')==SHA and x.get('name')==name and x.get('status')=='completed' and x.get('conclusion')=='success', f'Required reviewed run {run} is not successful on the pinned SHA.')
        record(name,{'id':run,'sha':SHA,'conclusion':'success'})
    w=repo_api('actions/workflows/'+WORKFLOW)
    need(w.get('state')=='active' and w.get('path')=='.github/workflows/federation-verifier-deploy.yml','Expected deployment workflow is not active.')
    record('deployment workflow active',WORKFLOW)

def check_env():
    info=repo_api('environments/'+ENV)
    rules=info.get('protection_rules',[])
    need(any(r.get('type')=='required_reviewers' and r.get('reviewers') for r in rules),'Existing environment lacks required reviewers; configure protection in GitHub settings first.')
    policy=info.get('deployment_branch_policy') or {}
    need(policy.get('custom_branch_policies') is True,'Environment must use selected deployment branches restricted to main.')
    branches=repo_api(f'environments/{ENV}/deployment-branch-policies?per_page=100')
    items=branches.get('branch_policies',[])
    need(branches.get('total_count')==1 and len(items)==1 and items[0].get('name')=='main' and items[0].get('type','branch')=='branch','Environment branch policies must permit only main (no tags).')
    record('protected GitHub environment',ENV)

def inspect_cloud(token):
    recovery=active_version(cf(SCRIPT+'/deployments',token))
    version=cf(SCRIPT+'/versions/'+recovery,token)
    need(version.get('id')==recovery,'Recovery version identity mismatch.')
    runtime=version.get('resources',{}).get('script_runtime',{})
    record('active recovery version',recovery)
    tag=runtime.get('migration_tag')
    # The version migration tag is optional. Confirm the current applied tag
    # using the canonical script metadata if the version omits it.
    if tag is None or tag == '':
        print('Version migration tag not reported; checking Worker scripts metadata.',flush=True)
        scripts=cf(BASE+'/workers/scripts',token)
        need(isinstance(scripts,list),'Worker scripts metadata response not understood.')
        rows=[r for r in scripts if isinstance(r,dict) and r.get('id')==WORKER]
        need(len(rows)==1,'Canonical Worker script metadata not uniquely identified.')
        tag=rows[0].get('migration_tag')
        record('migration metadata source','Worker scripts metadata')
    else:
        record('migration metadata source','active Worker version')
    report['migration_tag_status']='v1' if tag=='v1' else ('not_reported' if tag in (None,'') else 'different')
    save()
    need(tag=='v1','Latest applied migration tag is missing or differs from v1; reconcile actual migration history before deploying.')
    need(active_version(cf(SCRIPT+'/deployments',token))==recovery,'Active Worker version changed during migration verification.')
    record('live migration tag','v1')
    settings=cf(SCRIPT+'/settings',token)
    bindings=settings.get('bindings',[])
    need(isinstance(bindings,list),'Worker bindings response not understood.')
    do=unique_binding(bindings,'VERIFIER'); check_binding(do,'VERIFIER','durable_object_namespace')
    need(do.get('class_name')=='VerifierReceipt' or do.get('namespace_id'),'Durable Object class/namespace not identifiable.')
    need(do.get('script_name',WORKER) in (None,'',WORKER) and not do.get('dispatch_namespace'),'Durable Object points outside canonical Worker.')
    matches=[]
    for page in range(1,21):
        data=cf(BASE+f'/workers/durable_objects/namespaces?page={page}&per_page=100',token,True)
        rows=data.get('result',[])
        matches.extend(n for n in rows if n.get('class')=='VerifierReceipt' and n.get('script')==WORKER)
        total=data.get('result_info',{}).get('total_pages')
        if (isinstance(total,int) and page>=total) or len(rows)<100: break
    else: raise Blocked('Namespace pagination limit reached; manual reconciliation required.')
    need(len(matches)==1 and matches[0].get('use_sqlite') is True,'Expected unique SQLite namespace not verified.')
    ns=matches[0].get('id','')
    need(isinstance(ns,str) and re.fullmatch(r'[0-9a-f]{32}',ns),'Namespace ID missing or malformed.')
    need(not do.get('namespace_id') or do['namespace_id']==ns,'Namespace binding mismatch.')
    record('existing SQLite namespace',ns)
    database=cf(BASE+'/d1/database/'+DB,token)
    need(database.get('uuid')==DB and database.get('name')=='aift-verification-receipts','Existing D1 database identity not verified.')
    db=unique_binding(bindings,'DB')
    if db: need(db.get('type')=='d1' and (db.get('database_id') or db.get('id'))==DB,'Existing D1 binding points elsewhere.')
    record('existing D1 database',{'id':DB,'binding_already_present':bool(db)})
    schedules=cf(SCRIPT+'/schedules',token).get('schedules',[])
    need([s.get('cron') for s in schedules]==['0 * * * *'],'Live cron differs from reviewed configuration.')
    record('hourly schedule','0 * * * *')
    required=['EVIDENCE_READ_TOKEN','EVIDENCE_WRITE_TOKEN','OIDC_POLICY_JSON','GITHUB_READ_TOKEN']
    missing=[n for n in required if unique_binding(bindings,n).get('type')!='secret_text']
    report['checks']['runtime_secret_names_present']=[n for n in required if n not in missing]; report['missing_or_wrong_type_runtime_secrets']=missing; save()
    if missing: print('Runtime secret names missing or not secret_text: '+', '.join(missing))
    # Detect additional resource bindings that the reviewed Wrangler file may remove.
    extras=[b.get('name','?') for b in bindings if b.get('type') not in ('plain_text','json','secret_text') and b.get('name') not in ('VERIFIER','DB')]
    need(not extras,'Extra resource bindings exist; reconcile before deployment: '+', '.join(extras))
    return recovery,missing

def deployment_secrets():
    data=repo_api(f'environments/{ENV}/secrets?per_page=100')
    need(data.get('total_count',0)<=100,'Secret list pagination requires manual review.')
    return {item.get('name') for item in data.get('secrets',[])}

def verify_run(rid):
    run=repo_api(f'actions/runs/{rid}')
    need(run.get('head_sha')==SHA and run.get('head_branch')=='main' and str(run.get('workflow_id'))==WORKFLOW and run.get('event')=='workflow_dispatch','Existing run identity mismatch.')
    return run

def follow(rid, token=None):
    report['deployment_run_id']=rid; save()
    print(f'Workflow: https://github.com/{REPO}/actions/runs/{rid}', flush=True)
    deadline=time.monotonic()+args.watch_seconds
    while True:
        run=verify_run(rid)
        state=run.get('status')
        if state=='completed':
            report['workflow_conclusion']=run.get('conclusion'); save()
            need(run.get('conclusion')=='success','Deployment workflow failed or was cancelled; inspect the run and recovery plan. No automatic rollback or retry.')
            jobs=repo_api(f'actions/runs/{rid}/jobs?per_page=100')
            need(jobs.get('total_count',0)<=100,'Too many deployment jobs; manual review required.')
            actual=[j for j in jobs.get('jobs',[]) if j.get('name')=='deploy']
            need(len(actual)==1 and actual[0].get('conclusion')=='success','Deployment job did not actually succeed (a skipped job is not acceptance).')
            need(health()==SHA,'Successful workflow does not match live health.')
            record('successful deployment job',actual[0].get('id'))
            if token is None: token=get_token()
            version,missing=inspect_cloud(token)
            need(not missing,'Deployed runtime is missing required secret bindings.')
            need(report['checks']['existing D1 database']['binding_already_present'],'Deployed Worker D1 binding not established.')
            record('live deployed version',version)
            report['status']='deployment_health_matched'; save()
            print('GitHub deployment job succeeded, health matches SHA, and current Cloudflare bindings were inspected. Independent live lifecycle acceptance remains pending.')
            return 0
        if state in ('waiting','pending','action_required'):
            report['status']='deployment_waiting'; save()
            print('Deployment is awaiting GitHub action or approval. Review the recorded run; rerun this script afterward. No duplicate dispatch.')
            return 3
        if time.monotonic()>=deadline:
            report['status']='deployment_in_progress'; save()
            print('Deployment remains active. Rerun the same command or --resume to follow it without dispatching again.')
            return 3
        time.sleep(min(10,max(0,deadline-time.monotonic())))

if args.diagnostic_self_test:
    assert safe_api_codes({'errors':[{'code':6003,'message':'DO NOT PRINT'}, {'code':'secret'}, {'code':True}]}) == [6003]
    assert safe_api_codes({'errors':'unexpected'}) == []
    original_cf, original_record = cf, record
    calls = []
    def fake_cf(path, token):
        calls.append(path)
        return {'status':'active'}
    cf = fake_cf
    record = lambda *a: None
    assert verify_cloud_token('cfut_'+'A'*48).startswith('cfut_')
    assert verify_cloud_token('cfat_'+'B'*48).startswith('cfat_')
    assert calls == ['/user/tokens/verify', BASE+'/tokens/verify']
    cf = original_cf
    record = original_record
    # Inject a synthetic HTTP error containing mock secret content. Only code must survive.
    import io
    class FakeOpener:
        def open(self,*a,**kw):
            raise urllib.error.HTTPError('https://example.invalid',400,'Bad Request',{},io.BytesIO(b'{"errors":[{"code":6003,"message":"MOCK_SECRET"}]}'))
    original_opener = opener
    opener = FakeOpener()
    try: fetch_json('https://example.invalid', 'synthetic', label='test endpoint')
    except Blocked as e:
        assert 'test endpoint: HTTP 400' in str(e) and '6003' in str(e) and 'MOCK_SECRET' not in str(e)
    else: raise AssertionError('HTTP error not rejected')
    opener = original_opener
    root.rmdir()
    print('PASS: offline credential endpoint routing and HTTP error redaction tests')
    sys.exit(0)

# A durable local dispatch-intent marker prevents a second submission if the
# first request timed out before GitHub exposed a run ID. It contains no secrets.
intent_path=pathlib.Path.home()/('.aift-commission-dispatch-'+SHA+'.json')
lock=None
try:
    need(not args.provision_secret or args.deploy,'--provision-secret cannot be combined with read-only modes.')
    need(not args.retry_failed or args.deploy,'--retry-failed cannot be combined with read-only modes.')
    need(shutil.which('gh') is not None,'GitHub CLI not installed.')
    # Serialize local invocations. GitHub run checks and workflow concurrency are additional guards.
    lock_path=pathlib.Path.home()/'.aift-production-commission.lock'
    lock=os.open(lock_path,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK,0o600)
    st=os.fstat(lock)
    need(stat.S_ISREG(st.st_mode) and st.st_uid==os.getuid() and not st.st_mode&0o077,'Local lock must be an owner-private regular file.')
    try: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError: raise Blocked('Another commissioning process is active on this device.') from None
    gh('auth','status','--hostname','github.com'); record('GitHub authenticated')
    check_main(); record('exact canonical main',SHA); check_ci()
    live=health(); record('reported live source',live)
    runs=existing_runs()
    report['existing_dispatches']=[{'id':r['id'],'status':r.get('status'),'conclusion':r.get('conclusion')} for r in runs]; save()
    if intent_path.exists():
        need(not intent_path.is_symlink() and intent_path.is_file(),'Dispatch intent marker is not a regular file.')
        intent=json.loads(intent_path.read_text())
        known=set(intent.get('previous_run_ids',[]))
        discovered=[r for r in runs if r['id'] not in known]
        if not discovered:
            raise Blocked('Prior dispatch intent is unresolved. Inspect GitHub Actions and the local marker '+str(intent_path)+' before any manual retry; no new dispatch.')
        need(len(discovered)==1,'Ambiguous prior dispatch; inspect GitHub Actions.')
        if not args.preflight:
            intent_path.unlink()
    active=[r for r in runs if r.get('status')!='completed']
    success=[r for r in runs if r.get('conclusion')=='success']
    need(len(active)<=1,'Multiple active deployment runs; inspect GitHub manually.')
    if active and not args.preflight:
        print('Existing active deployment found: resuming, not redispatching.')
        sys.exit(follow(active[0]['id']))
    if live==SHA and success and not args.preflight:
        print('Existing successful deployment found: verifying, not redispatching.')
        sys.exit(follow(max(success,key=lambda r:r['id'])['id']))
    if args.resume:
        if runs: sys.exit(follow(max(runs,key=lambda r:r['id'])['id']))
        raise Blocked('No deployment workflow run exists for the reviewed SHA; use normal commissioning mode.')
    token=get_token(); recovery,missing=inspect_cloud(token)
    report['predeploy_recovery_version']=recovery; save()
    check_env()
    present=SECRET in deployment_secrets()
    report['checks']['deployment_secret_name_present']=present; save()
    print(f'Active version: {recovery}\nDeployment secret exists: {present}')
    if args.preflight:
        report['status']='preflight_incomplete' if missing or not present else 'preflight_complete'; save()
        print('READ-ONLY PREFLIGHT: no GitHub or Cloudflare changes. Secret names do not prove credential validity or rollback compatibility.')
        sys.exit(3 if missing or not present else 0)
    if live==SHA:
        raise Blocked('Worker already reports the SHA but no successful GitHub deployment run proves it; independent investigation required.')
    need(not missing,'Runtime secret names must be provisioned securely by the authorized Cloudflare operator before deployment.')
    need(not success,'A previous successful run does not match live health; investigate before deploying again.')
    if runs: need(args.retry_failed,'A prior failed/cancelled dispatch exists. Review it before explicitly using --retry-failed.')
    print('Review the recovery version, actual rollback compatibility, D1 schema and historical records, trusted OIDC policy and renewable GitHub App credential readiness. Secret names are not proof of valid values. This workflow does not mint App credentials.')
    provision=not present
    if provision:
        print('The deployment secret is missing. Authorization will also provision it using the supplied token. Confirm it has the required scoped deploy permissions.')
    ask('Authorize this exact SHA, the reviewed recovery plan, environment updates and GitHub-driven deployment: '+SHA,'DEPLOY')
    check_main(); check_env()
    need(active_version(cf(SCRIPT+'/deployments',token))==recovery,'Active Worker changed during preflight; repeat recovery review.')
    need(health()==live,'Live health source changed during preflight.')
    if provision:
        need(SECRET not in deployment_secrets(),'Deployment secret appeared concurrently; rerun without overwriting it.')
        gh('secret','set',SECRET,'--repo',REPO,'--env',ENV,data=token+'\n'); report['mutations'].append('deployment secret provisioned'); save()
        need(SECRET in deployment_secrets(),'Deployment secret name not visible after provisioning.')
    for k,v in {'VERIFIER_APPROVED_SHA':SHA,'VERIFIER_CONFIRMED_MIGRATION':'v1','VERIFIER_RECOVERY_VERSION':recovery}.items():
        # Set only missing or differing values. Never read secret values.
        listing=repo_api(f'environments/{ENV}/variables?per_page=100')
        need(listing.get('total_count',0)<=100,'Environment variable pagination requires manual review.')
        current={item.get('name'):item.get('value') for item in listing.get('variables',[])}
        if current.get(k)!=v:
            gh('variable','set',k,'--repo',REPO,'--env',ENV,'--body',v)
            report['mutations'].append(k+' configured'); save()
        result=repo_api(f'environments/{ENV}/variables/{k}')
        need(result.get('value')==v,'Environment variable readback mismatch: '+k)
    check_main(); check_env(); need(active_version(cf(SCRIPT+'/deployments',token))==recovery,'Worker changed before dispatch; review again.')
    before={r['id'] for r in runs}
    need({r['id'] for r in existing_runs()}==before,'Concurrent dispatch detected; inspect existing runs.')
    report['status']='dispatch_requested'; save()
    with intent_path.open('x') as marker:
        json.dump({'sha':SHA,'previous_run_ids':sorted(before),'created_at':utc()},marker)
        marker.flush(); os.fsync(marker.fileno())
    gh('workflow','run',WORKFLOW,'--repo',REPO,'--ref','main','-f','sha='+SHA,'-f','confirm=DEPLOY')
    report['mutations'].append('GitHub workflow dispatch accepted'); save()
    print('Dispatch accepted; protected environment approval may be required.')
    found=None
    for _ in range(15):
        new=[r for r in existing_runs() if r['id'] not in before]
        if len(new)==1: found=new[0]; break
        if len(new)>1: raise Blocked('Multiple new runs; inspect GitHub without redispatching.')
        time.sleep(4)
    need(found is not None,'Dispatch accepted but run ID not visible; inspect Actions before retrying.')
    intent_path.unlink()
    sys.exit(follow(found['id'],token))
except (Blocked, subprocess.TimeoutExpired, OSError, KeyError, TypeError, ValueError) as e:
    report['status']='blocked'; report['blocker']=str(e) if isinstance(e,Blocked) else type(e).__name__; save()
    print('BLOCKED: '+report['blocker'],file=sys.stderr); sys.exit(1)
except (KeyboardInterrupt, EOFError):
    report['status']='interrupted'; save(); print('Interrupted; inspect any recorded run before retrying.',file=sys.stderr); sys.exit(130)
finally:
    if lock is not None: os.close(lock)
    report['finished_at']=utc(); save(); print('Non-secret evidence report: '+str(path))
PY
