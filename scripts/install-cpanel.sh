#!/usr/bin/env bash
# Installs (or updates) cpanel-mcp-fr in remote mode on a cPanel account with CloudLinux "Setup Node.js App"
# (o2switch and most shared hosts). Run it in the cPanel Terminal, as the account user:
#
#   git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/cpanel-mcp-fr
#   bash ~/cpanel-mcp-fr/scripts/install-cpanel.sh mcp.example.com
#
# What it does, skipping what already exists (safe to run again to update):
#   1. creates the subdomain (its own folder, ~/<subdomain> by default)
#   2. asks cPanel for a certificate (AutoSSL) and waits for it
#   3. creates the Node.js application, installs and builds the code
#   4. creates a dedicated cPanel API token (1 year) and saves it in the settings file, mode 600, never shown
#   5. runs `remote-setup`: you type the owner password yourself (not shown)
#   6. restarts the application and checks the address
#
# Options: --dir <folder> (subdomain folder), --node <major> (Node.js version), --yes (no confirmation),
#          --managed-account (recommended on o2switch: the connector runs in a separate account, a "Lune", and
#          manages your main account; you give its host, user and an API token of it, typed without being shown)
set -euo pipefail
# Normal rights for web folders (Apache must enter the subdomain folder); secrets get 600/700 explicitly below.
umask 022

APP_ROOT_NAME="cpanel-mcp-fr"
APP_ROOT="$HOME/$APP_ROOT_NAME"
CONFIG="${CPANEL_MCP_CONFIG:-$HOME/.config/cpanel-mcp-fr/config.json}"
DOMAIN="" DIR="" NODE_MAJOR="" ASSUME_YES=0 MANAGED=0

say()  { printf '\033[1m▸ %s\033[0m\n' "$*"; }
ok()   { printf '  ✓ %s\n' "$*"; }
warn() { printf '  ⚠ %s\n' "$*" >&2; }
die()  { printf '\n✗ %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="${2:-}"; shift 2 ;;
    --node) NODE_MAJOR="${2:-}"; shift 2 ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    --managed-account) MANAGED=1; shift ;;
    -h|--help) sed -n '2,21p' "$0"; exit 0 ;;
    -*) die "Unknown option: $1" ;;
    *) DOMAIN="$1"; shift ;;
  esac
done

# ---------------------------------------------------------------- checks
for c in uapi cloudlinux-selector python3 git curl; do
  command -v "$c" >/dev/null 2>&1 || die "'$c' not found. Run this in the cPanel Terminal of a host with 'Setup Node.js App' (CloudLinux)."
done
[ -f "$APP_ROOT/package.json" ] || die "The code is not in $APP_ROOT. First run: git clone https://github.com/Prince-des-Lilas-III/cpanel-mcp-fr.git ~/$APP_ROOT_NAME"

if [ -z "$DOMAIN" ]; then read -r -p "Subdomain for the server (e.g. mcp.example.com): " DOMAIN; fi
DOMAIN="$(printf '%s' "$DOMAIN" | tr 'A-Z' 'a-z' | sed -e 's#^https\?://##' -e 's#/.*$##' -e 's/\.$//')"
grep -Eq '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' <<<"$DOMAIN" || die "Not a domain name: $DOMAIN"
DIR="${DIR:-$DOMAIN}"
DIR="${DIR#"$HOME"/}"; DIR="${DIR#/}"
case "$DIR" in ""|*..*) die "Bad folder: $DIR" ;; esac
[ "$DIR" != "$APP_ROOT_NAME" ] || die "The subdomain folder must not be the code folder ($APP_ROOT_NAME)."

# JSON helper: reads JSON on stdin, runs a Python expression on `d`
pj() { python3 -c "import json,sys
d=json.load(sys.stdin)
$1"; }
uapi_json() { uapi --output=json "$@"; }
uapi_ok() { pj 'r=d.get("result",d); sys.exit(0 if r.get("status")==1 else 1)'; }
uapi_err() { pj 'r=d.get("result",d); print("; ".join(r.get("errors") or ["unknown error"]))'; }

# Domains of the account → parent domain of the subdomain (longest match)
DOMAINS_JSON="$(uapi_json DomainInfo list_domains)"
# (no process substitution: the cPanel Terminal runs in CageFS, without /dev/fd)
FOUND="$(printf '%s' "$DOMAINS_JSON" | pj "
r=d.get('result',d)['data']; dom='$DOMAIN'
roots=[r.get('main_domain')]+list(r.get('addon_domains') or [])
subs=set(r.get('sub_domains') or [])
cands=[x for x in roots if x and dom.endswith('.'+x)]
root=max(cands,key=len) if cands else ''
print(root or '-', 'yes' if dom in subs else 'no')")"
ROOT="${FOUND% *}"; EXISTS="${FOUND#* }"
[ "$ROOT" != "-" ] || die "$DOMAIN is not under a domain of this account."
SUB="${DOMAIN%."$ROOT"}"

# Node.js version: highest available ≥ 20 (or --node)
if [ -z "$NODE_MAJOR" ]; then
  NODE_MAJOR="$(cloudlinux-selector get --json --interpreter nodejs 2>/dev/null | pj "
import re
vs=set()
def walk(x):
    if isinstance(x,dict):
        for k,v in x.items():
            m=re.match(r'^(\d+)(\.\d+)*$',str(k))
            if m and not (isinstance(v,dict) and v.get('status') in ('disabled','not_installed')): vs.add(int(m.group(1)))
            walk(v)
    elif isinstance(x,list):
        for v in x: walk(v)
walk(d)
ok=[v for v in vs if v>=20]
print(max(ok) if ok else '')")" || true
fi
[ -n "$NODE_MAJOR" ] || die "No Node.js 20 or newer offered by Setup Node.js App. Use --node <version> if you know one."

HAS_TOKEN="$(python3 -c "import json,sys
try: print('yes' if json.load(open(sys.argv[1])).get('cpanel',{}).get('api_token') else 'no')
except Exception: print('no')" "$CONFIG")"

cat <<EOF

cpanel-mcp-fr — remote installation
  Subdomain        $DOMAIN $( [ "$EXISTS" = yes ] && echo "(exists, kept)" || echo "(created in ~/$DIR)")
  Certificate      AutoSSL for $DOMAIN
  Application      ~/$APP_ROOT_NAME, Node.js $NODE_MAJOR, startup file app.cjs
  cPanel API token $( [ "$HAS_TOKEN" = yes ] && echo "already in the settings file (kept)" || { [ "$MANAGED" = 1 ] && echo "token of your MAIN account, typed by you (not shown), checked, saved" || echo "new dedicated token, 1 year, saved without being shown"; })
  Managed account  $( [ "$MANAGED" = 1 ] && echo "another account (you give its host and user)" || echo "this account ($(id -un))")
  Settings file    $CONFIG (mode 600)
Nothing is deleted. You will type the owner password yourself.

EOF
if [ "$ASSUME_YES" != 1 ]; then
  read -r -p "Continue? (y/N) " a
  case "$a" in y|Y|o|O|yes|oui) ;; *) die "Stopped, nothing changed." ;; esac
fi

# ---------------------------------------------------------------- 1. subdomain
say "1/6 Subdomain"
if [ "$EXISTS" = yes ]; then ok "$DOMAIN already exists"
else
  out="$(uapi_json SubDomain addsubdomain domain="$SUB" rootdomain="$ROOT" dir="$DIR")"
  printf '%s' "$out" | uapi_ok || die "Subdomain not created: $(printf '%s' "$out" | uapi_err)"
  ok "$DOMAIN created (~/$DIR)"
fi
# The web server must be able to enter the folder (a folder made with umask 077 gives Let's Encrypt a 403).
if [ -d "$HOME/$DIR" ] && [ "$(stat -c %a "$HOME/$DIR")" != 755 ]; then
  chmod 755 "$HOME/$DIR" && ok "rights of ~/$DIR set to 755"
fi

# ---------------------------------------------------------------- 2. certificate
say "2/6 Certificate"
has_cert() {
  uapi_json SSL installed_hosts | pj "
dom='$DOMAIN'; hit=False
for h in d.get('result',d).get('data') or []:
    names=set(h.get('domains') or [])|set((h.get('certificate') or {}).get('domains') or [])|{h.get('servername')}
    if dom in names: hit=True
sys.exit(0 if hit else 1)" 2>/dev/null
}
if has_cert; then ok "a certificate is already installed"
else
  if uapi_json SSL start_autossl_check | uapi_ok 2>/dev/null; then
    printf '  waiting for AutoSSL (up to 3 minutes)'
    for _ in $(seq 1 18); do has_cert && break; printf '.'; sleep "${CPANEL_MCP_WAIT:-10}"; done; echo
  fi
  if has_cert; then ok "certificate installed"
  else
    warn "No certificate yet. In cPanel › Let's Encrypt SSL (or SSL/TLS Status), generate one for $DOMAIN, then run this script again."
    CERT_MISSING=1
  fi
fi

# ---------------------------------------------------------------- 3. application and code
say "3/6 Application and code"
if [ -d "$APP_ROOT/.git" ]; then
  git -C "$APP_ROOT" pull --ff-only --quiet && ok "code up to date ($(git -C "$APP_ROOT" describe --tags --always 2>/dev/null))" || warn "git pull failed: the current code is kept"
fi
VENV="$HOME/nodevenv/$APP_ROOT_NAME/$NODE_MAJOR"
# Ask Setup Node.js App which applications exist (a deleted application can leave its environment folder behind).
APP_STATE="$(cloudlinux-selector get --json --interpreter nodejs 2>/dev/null | pj "
root='$APP_ROOT_NAME'; found=None; listed=False
def walk(x):
    global found, listed
    if isinstance(x,dict):
        for k,v in x.items():
            if k=='applications': listed=True
            if k==root and isinstance(v,dict) and ('domain' in v or 'app_uri' in v or 'startup_file' in v): found=v
            walk(v)
    elif isinstance(x,list):
        for v in x: walk(v)
walk(d)
print(('absent' if listed else 'unknown') if found is None else 'present '+str(found.get('domain','')))" 2>/dev/null || echo unknown)"
case "$APP_STATE" in
  "present $DOMAIN") ok "application already created" ;;
  present\ *) warn "the application exists but points to ${APP_STATE#present }: in Setup Node.js App, pencil › Application URL › $DOMAIN › Save, then run this script again."
           die "Application on another address." ;;
  absent) out="$(cloudlinux-selector create --json --interpreter nodejs --version "$NODE_MAJOR" --app-root "$APP_ROOT_NAME" \
            --domain "$DOMAIN" --app-uri / --app-mode production --startup-file app.cjs 2>&1)" || die "Application not created: $out"
          ok "application created (Node.js $NODE_MAJOR, $DOMAIN, app.cjs)" ;;
  *) if [ -d "$VENV" ]; then ok "application already created"
     else
  out="$(cloudlinux-selector create --json --interpreter nodejs --version "$NODE_MAJOR" --app-root "$APP_ROOT_NAME" \
          --domain "$DOMAIN" --app-uri / --app-mode production --startup-file app.cjs 2>&1)" \
    || die "Application not created: $out"
  ok "application created"
     fi ;;
esac
[ -f "$VENV/bin/activate" ] || die "Node.js environment not found in $VENV."
# CloudLinux keeps the modules in the application's environment: node_modules must be a link to it.
# A real folder (left by a deleted application, or a manual npm install) blocks the install.
NM="$APP_ROOT/node_modules"
if [ -e "$NM" ] && [ ! -L "$NM" ]; then
  rm -rf "$NM" && ok "old node_modules folder removed (dependencies only, reinstalled below)"
fi
if [ ! -L "$NM" ]; then
  cloudlinux-selector install-modules --json --interpreter nodejs --app-root "$APP_ROOT_NAME" >/dev/null 2>&1 \
    || warn "Setup Node.js App could not install the modules (Run NPM Install): trying npm directly"
  [ -L "$NM" ] && ok "node_modules linked to the application's environment"
fi
# shellcheck disable=SC1091
( set +u; source "$VENV/bin/activate"; cd "$APP_ROOT" && npm install --include=dev --no-audit --no-fund --loglevel=error && npm run build --silent ) \
  || die "Install or build failed (see above)."
# npm may rewrite package-lock.json (other npm version): put it back so the copy stays clean for updates.
git -C "$APP_ROOT" checkout -- package-lock.json 2>/dev/null || true
ok "dependencies installed, code built"
# Apache (user nobody) must read the Passenger .htaccess written in the subdomain folder, or every request gets a 403.
HTACCESS="$HOME/$DIR/.htaccess"
if [ -f "$HTACCESS" ] && [ "$(stat -c %a "$HTACCESS")" != 644 ]; then
  chmod 644 "$HTACCESS" && ok "rights of ~/$DIR/.htaccess set to 644"
fi

# ---------------------------------------------------------------- 4. API token
say "4/6 cPanel API token"
mkdir -p "$(dirname "$CONFIG")"; chmod 700 "$(dirname "$CONFIG")"
if [ "$HAS_TOKEN" = yes ]; then ok "already in the settings file"
elif [ "$MANAGED" = 1 ]; then
  # The connector runs here (a separate account) and manages your MAIN account through its API.
  echo "  In the cPanel of your MAIN account: Security › Manage API Tokens › Create (with an expiry date)."
  read -r -p "  Main account server (e.g. yourserver.o2switch.net): " M_HOST
  read -r -p "  Main account user name: " M_USER
  read -r -p "  Name you gave that token (for its protection, optional): " M_TOKEN_NAME
  printf '  Paste the token (not shown): '
  # Read without echo; the token then goes to Python through a pipe: never on screen, in argv, the environment or the history.
  IFS= read -rs M_TOKEN; echo
  [ -n "$M_HOST" ] && [ -n "$M_USER" ] && [ -n "$M_TOKEN" ] || die "Server, user and token are needed."
  printf '%s\n' "$M_TOKEN" | python3 -c "
import json,os,sys,ssl,urllib.request,urllib.error
tok=sys.stdin.readline().strip()
path,host,user,name=sys.argv[1:5]
host=host.strip().replace('https://','').split('/')[0].split(':')[0]
req=urllib.request.Request(f'https://{host}:2083/execute/Variables/get_user_information',headers={'Authorization':f'cpanel {user}:{tok}'})
try:
    with urllib.request.urlopen(req,timeout=20,context=ssl.create_default_context()) as r: d=json.load(r)
except urllib.error.HTTPError as e:
    if e.code in (401,403): sys.exit('Token refused by cPanel for '+user+'@'+host+' (check the user name and the token).')
    sys.exit('Cannot check the token on '+host+': HTTP '+str(e.code))
except Exception as e:
    sys.exit('Cannot check the token on '+host+': '+str(e).replace(tok,'[masked]'))
res=d.get('result',d)
if res.get('status')!=1 or (res.get('data') or {}).get('user')!=user:
    sys.exit('Token refused by cPanel for '+user+'@'+host+'.')
try: cfg=json.load(open(path))
except Exception: cfg={}
cfg['cpanel']={'host':host,'username':user,'api_token':tok}
if name.strip():
    cp=cfg.setdefault('connector_protection',{})
    cp['token_names']=sorted(set(cp.get('token_names') or [])|{name.strip()})
fd=os.open(path+'.tmp',os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
with os.fdopen(fd,'w') as f: json.dump(cfg,f,indent=2); f.write('\n')
os.replace(path+'.tmp',path); os.chmod(path,0o600)
print('  ✓ token checked with cPanel and saved for '+user+'@'+host)
" "$CONFIG" "$M_HOST" "$M_USER" "$M_TOKEN_NAME" || die "API token step failed."
  unset M_TOKEN
else
  TOKEN_NAME="cpanel-mcp-fr-$(date +%Y%m%d%H%M)"
  EXPIRES=$(( $(date +%s) + 365*86400 ))
  # The token goes from uapi to the file through a pipe: never on screen, in a variable or in the shell history.
  uapi_json Tokens create_full_access name="$TOKEN_NAME" expires_at="$EXPIRES" | python3 -c "
import json,os,sys,socket
d=json.load(sys.stdin); r=d.get('result',d)
if r.get('status')!=1: sys.exit('Token not created: '+'; '.join(r.get('errors') or ['unknown error']))
tok=(r.get('data') or {}).get('token')
if not tok: sys.exit('Token not created: empty answer')
path,user,name=sys.argv[1],sys.argv[2],sys.argv[3]
try: cfg=json.load(open(path))
except Exception: cfg={}
host=socket.getfqdn()
cfg['cpanel']={'host':host,'username':user,'api_token':tok}
cp=cfg.setdefault('connector_protection',{})
cp['token_names']=sorted(set(cp.get('token_names') or [])|{name})
fd=os.open(path+'.tmp',os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
with os.fdopen(fd,'w') as f: json.dump(cfg,f,indent=2); f.write('\n')
os.replace(path+'.tmp',path); os.chmod(path,0o600)
print('  ✓ token \"'+name+'\" created (expires in 1 year), saved for '+user+'@'+host)
" "$CONFIG" "${USER:-$(id -un)}" "$TOKEN_NAME" || die "API token step failed."
fi

# ---------------------------------------------------------------- 5. remote settings
say "5/6 Remote settings (owner password: typed by you, not shown)"
( set +u; source "$VENV/bin/activate"; cd "$APP_ROOT" && CPANEL_MCP_CONFIG="$CONFIG" node dist/index.js remote-setup --url="https://$DOMAIN" ) \
  || die "remote-setup stopped. Run the script again to finish."
chmod 600 "$CONFIG"

# ---------------------------------------------------------------- 6. restart and check
say "6/6 Restart and check"
cloudlinux-selector restart --json --interpreter nodejs --app-root "$APP_ROOT_NAME" >/dev/null 2>&1 || warn "restart failed: use Setup Node.js App › Restart"
sleep "${CPANEL_MCP_WAIT:-5}"
PROBLEMS=0
code_get="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://$DOMAIN/" 2>/dev/null || true)"
case "$code_get" in
  200) ok "https://$DOMAIN/ answers" ;;
  000) PROBLEMS=1; warn "https://$DOMAIN/ does not answer$( [ -n "${CERT_MISSING:-}" ] && echo " (no certificate yet: generate it in cPanel › Let's Encrypt SSL, then run this script again)" || echo ": wait a minute, then run this script again")." ;;
  403) PROBLEMS=1; warn "https://$DOMAIN/ answers 403: the web server cannot read ~/$DIR or its .htaccess. Check: ls -la ~/$DIR (folder 755, .htaccess 644)." ;;
  *)   PROBLEMS=1; warn "https://$DOMAIN/ answers $code_get: look at the application in Setup Node.js App (log, Restart)." ;;
esac
if [ "$code_get" = 200 ]; then
  # Assistants register with a POST. An incomplete one must reach the connector (400 in JSON);
  # a 406 means the host's web firewall (ModSecurity) blocks it before.
  post="$(curl -s -o /dev/null -w '%{http_code} %{content_type}' --max-time 20 -X POST "https://$DOMAIN/register" \
          -H 'Content-Type: application/json' -d '{"client_name":"install-check"}' 2>/dev/null || true)"
  case "$post" in
    "400 application/json"*) ok "assistants can register (POST requests reach the connector)" ;;
    406*|403*) PROBLEMS=1; warn "POST requests are blocked by the host's web firewall (answer ${post%% *}): assistants cannot connect.
      In cPanel › ModSecurity, turn it off for $DOMAIN only (keep it on for your other domains), wait a minute,
      then run this script again. No ModSecurity tool? Ask your host to allow JSON POST requests to $DOMAIN
      (paths /register, /authorize, /token, /revoke, /mcp)." ;;
    *) PROBLEMS=1; warn "unexpected answer to a test registration (${post:-none}): look at the application in Setup Node.js App." ;;
  esac
fi

if [ "$PROBLEMS" != 0 ]; then
  echo; echo "Not finished: fix the point(s) marked ⚠ above, then run this script again (nothing is created twice)."
  exit 1
fi

cat <<EOF

Done. Add the connector in your assistant with this address:

    https://$DOMAIN/mcp

Management panel (settings, connections, updates): https://$DOMAIN/admin
Sign-in on the connector's pages: user name $DOMAIN (changeable in the panel) and the owner password.

The authorisation page opens: accept it ONLY right after clicking "Connect" yourself, check that the return
address is your assistant's, then type the owner password. To update later, run this script again.
EOF
