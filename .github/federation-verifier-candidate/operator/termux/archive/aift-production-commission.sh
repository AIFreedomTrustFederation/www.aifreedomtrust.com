#!/usr/bin/env bash
# AIFT protected commissioning, no local Cloudflare mutations.
set +x
set -euo pipefail
umask 077
command -v python >/dev/null || { echo 'Python is required (already installed by the updater).' >&2; exit 1; }
exec python - "$@" <<'PY'
import argparse, datetime, getpass, json, os, pathlib, re, shutil, stat, subprocess, sys, tempfile, time
import urllib.request, urllib.error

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

parser = argparse.ArgumentParser(description='Read-only commissioning preflight; --deploy explicitly enables GitHub configuration and dispatch.')
parser.add_argument('--deploy', action='store_true', help='Configure existing protected GitHub environment and dispatch after confirmation.')
parser.add_argument('--token-file', type=pathlib.Path, help='Existing owner-private Cloudflare API token file (not a PEM or JSON file).')
parser.add_argument('--provision-secret', action='store_true', help='With --deploy, set the environment deployment secret only if absent, using the supplied scoped token.')
parser.add_argument('--retry-failed', action='store_true', help='With --deploy, allow a new run after a failed/cancelled dispatch, after review.')
parser.add_argument('--self-test', action='store_true', help='Run offline parser checks only.')
args = parser.parse_args()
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

report = {'started_at':utc(), 'repository':REPO, 'approved_candidate':SHA, 'mode':'deploy' if args.deploy else 'preflight', 'checks':{}, 'mutations':[], 'operational_acceptance':False}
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
def fetch_json(url, token=None):
    headers = {'Accept':'application/json','User-Agent':'AIFT-commission/1'}
    if token: headers['Authorization'] = 'Bearer '+token
    try:
        with opener.open(urllib.request.Request(url, headers=headers, method='GET'), timeout=25) as response:
            body = response.read(4*1024*1024+1)
        need(len(body)<=4*1024*1024,'API response exceeds limit.')
        return json.loads(body)
    except urllib.error.HTTPError as e: raise Blocked(f'HTTPS request failed ({e.code}); verify token scope or endpoint. Response withheld.') from None
    except (urllib.error.URLError, TimeoutError, ValueError): raise Blocked('HTTPS request or JSON decoding failed.') from None

def cf(path, token, full=False):
    obj = fetch_json('https://api.cloudflare.com/client/v4'+path, token)
    need(obj.get('success') is True,'Cloudflare API did not confirm success.')
    return obj if full else obj['result']

def health():
    obj = fetch_json(HEALTH)
    need(obj.get('status')=='ok' and obj.get('service')==WORKER,'Worker health response did not identify a healthy verifier.')
    commit = obj.get('sourceCommit','')
    need(isinstance(commit,str) and HEX.fullmatch(commit),'Worker reported no valid source commit.')
    return commit

def get_token():
    if args.token_file:
        p = args.token_file.expanduser(); s = p.lstat()
        need(stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and not s.st_mode&0o077 and s.st_size<=4096, 'Token file must be a regular owner-private file (chmod 600); do not use shared Downloads.')
        token = p.read_text().strip()
    else:
        token = os.environ.get('VERIFIER_CLOUDFLARE_DEPLOY_TOKEN') or os.environ.get('CLOUDFLARE_API_TOKEN') or ''
        if not token and sys.stdin.isatty(): token=getpass.getpass('Cloudflare API token (hidden; never paste into chat): ')
        elif not token:
            # Python stdin contains this script, so read the controlling terminal.
            try:
                with open('/dev/tty','r+') as tty: token=getpass.getpass('Cloudflare API token (hidden; never paste into chat): ',stream=tty)
            except OSError: raise Blocked('No Cloudflare credential available. Set a scoped token securely or use --token-file.') from None
    need(re.fullmatch(r'[A-Za-z0-9_-]{20,512}',token) is not None,'Cloudflare token missing or malformed.')
    return token

def ask(prompt, expected):
    try:
        with open('/dev/tty','r+') as tty:
            tty.write(prompt+'\nType '+expected+' to continue: '); tty.flush(); answer=tty.readline().strip()
    except OSError: raise Blocked('Interactive terminal confirmation is required.') from None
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
    need(runtime.get('migration_tag')=='v1','Live version does not report migration tag v1; no deployment.')
    record('active recovery version',recovery); record('live migration tag','v1')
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

try:
    need(not args.provision_secret or args.deploy,'--provision-secret requires --deploy.')
    need(not args.retry_failed or args.deploy,'--retry-failed requires --deploy.')
    need(shutil.which('gh') is not None,'GitHub CLI not installed.')
    gh('auth','status','--hostname','github.com'); record('GitHub authenticated')
    check_main(); record('exact canonical main',SHA); check_ci()
    live=health(); record('reported live source',live)
    if live==SHA:
        report['status']='already_live_reported'; save(); print('Worker already reports this SHA; no dispatch. Independent acceptance still required.'); sys.exit(0)
    # Read-only Cloudflare inspection can succeed even before GitHub environment exists.
    token=get_token(); recovery,missing=inspect_cloud(token)
    check_env()
    secrets=repo_api(f'environments/{ENV}/secrets?per_page=100')
    need(secrets.get('total_count',0)<=100,'Secret list pagination requires manual review.')
    present=any(s.get('name')==SECRET for s in secrets.get('secrets',[]))
    report['checks']['deployment_secret_name_present']=present; save()
    print(f'Recovery version: {recovery}\nDeployment secret exists: {present}')
    runs=existing_runs()
    report['existing_dispatches']=[{'id':r['id'],'status':r.get('status'),'conclusion':r.get('conclusion')} for r in runs]; save()
    if not args.deploy:
        report['status']='preflight_only'; save(); print('READ-ONLY PREFLIGHT COMPLETE. No GitHub or Cloudflare changes.'); sys.exit(0)
    need(not missing,'Runtime secret names must be provisioned securely by the authorized Cloudflare operator before deployment.')
    need(present or args.provision_secret,'Deployment secret missing. Configure it in the protected environment, or rerun with --deploy --provision-secret using a deployment-scoped token.')
    need(not any(r.get('status')!='completed' for r in runs),'Existing deployment run is active; inspect it rather than dispatching again.')
    if runs:
        need(not any(r.get('conclusion')=='success' for r in runs),'An existing successful run does not match live health; investigate before any new dispatch.')
        need(args.retry_failed,'A prior dispatch exists. Review its failure before explicitly using --retry-failed.')
    print('Before proceeding: confirm actual rollback compatibility, D1 schema and historical record preservation, trusted OIDC policy, and renewable App credential readiness. Secret names alone do not prove valid values. The existing deploy workflow does not mint App credentials.')
    ask('Authorize this exact SHA, existing environment variable updates, recovery plan and GitHub-driven deployment. '+SHA,'DEPLOY')
    check_main(); check_env()
    need(active_version(cf(SCRIPT+'/deployments',token))==recovery,'Active Worker changed during preflight; repeat recovery review.')
    need(health()==live,'Live health source changed during preflight.')
    if not present:
        ask('Use the supplied scoped Cloudflare token as the protected GitHub deploy secret. No existing secret will be replaced.','PROVISION')
        gh('secret','set',SECRET,'--repo',REPO,'--env',ENV,data=token+'\n'); report['mutations'].append('deployment secret provisioned'); save()
    for k,v in {'VERIFIER_APPROVED_SHA':SHA,'VERIFIER_CONFIRMED_MIGRATION':'v1','VERIFIER_RECOVERY_VERSION':recovery}.items():
        gh('variable','set',k,'--repo',REPO,'--env',ENV,'--body',v)
        report['mutations'].append(k+' configured'); save()
        result=repo_api(f'environments/{ENV}/variables/{k}')
        need(result.get('value')==v,'Environment variable readback mismatch: '+k)
    check_main(); need(active_version(cf(SCRIPT+'/deployments',token))==recovery,'Worker changed before dispatch; review again.')
    before={r['id'] for r in runs}
    need({r['id'] for r in existing_runs()}==before,'A concurrent dispatch was detected; inspect existing runs.')
    # Record intent before dispatch. Never blindly retry an ambiguous network response.
    report['status']='dispatch_requested'; save()
    gh('workflow','run',WORKFLOW,'--repo',REPO,'--ref','main','-f','sha='+SHA,'-f','confirm=DEPLOY')
    report['mutations'].append('GitHub workflow dispatch accepted'); save()
    print('Dispatch accepted. GitHub environment reviewer approval may be required.')
    found=None
    for _ in range(15):
        new=[r for r in existing_runs() if r['id'] not in before]
        if len(new)==1: found=new[0]; break
        if len(new)>1: raise Blocked('Multiple new runs; inspect GitHub without redispatching.')
        time.sleep(4)
    need(found is not None,'Dispatch accepted but run ID not yet visible. Inspect Actions; do not redispatch blindly.')
    rid=found['id']; report['deployment_run_id']=rid; save()
    print(f'Workflow: https://github.com/{REPO}/actions/runs/{rid}')
    # Bounded polling; a pending review is not an error or an instruction to bypass it.
    for _ in range(30):
        run=repo_api(f'actions/runs/{rid}')
        if run.get('status')=='completed':
            report['workflow_conclusion']=run.get('conclusion'); save()
            need(run.get('conclusion')=='success','Deployment workflow did not succeed; review recovery plan and logs. No automatic rollback.')
            need(health()==SHA,'Workflow succeeded but Worker health source does not match.')
            report['status']='deployment_health_matched'; save(); print('Deployment workflow successful and Worker reports exact SHA. Independent operational acceptance is still required.'); break
        if run.get('status')=='waiting':
            report['status']='waiting_for_environment_approval'; save(); print('GitHub is waiting for protected environment approval. Review the workflow in GitHub.'); break
        time.sleep(10)
    else:
        report['status']='deployment_in_progress'; save(); print('Run is still active. Inspect the recorded run; do not dispatch again.')
except (Blocked, subprocess.TimeoutExpired, OSError, KeyError, TypeError, ValueError) as e:
    report['status']='blocked'; report['blocker']=str(e) if isinstance(e,Blocked) else type(e).__name__; save()
    print('BLOCKED: '+report['blocker'],file=sys.stderr); sys.exit(1)
finally:
    report['finished_at']=utc(); save(); print('Non-secret evidence report: '+str(path))
PY
