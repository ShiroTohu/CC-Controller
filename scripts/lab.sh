#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."

if [[ "${1:-}" == init ]]; then
  umask 077
  mkdir -p .lab
  scratch=$(mktemp -d .lab/init.XXXXXX)
  trap 'rm -rf -- "$scratch"' EXIT

  if [[ ! -e .env.lab ]]; then
    for key in LAB_POSTGRES_PASSWORD LAB_GRAFANA_PASSWORD LAB_AUTHENTIK_POSTGRES_PASSWORD \
      LAB_AUTHENTIK_SECRET_KEY LAB_AUTHENTIK_PASSWORD LAB_OIDC_CLIENT_SECRET; do
      secret=$(openssl rand -hex 32)
      printf '%s=%s\n' "$key" "$secret"
    done > "$scratch/env"
    ln "$scratch/env" .env.lab
  fi

  if [[ ! -e .lab/tls ]]; then
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$scratch/ca.key" 2>/dev/null
    openssl req -x509 -new -key "$scratch/ca.key" -out "$scratch/ca.crt" \
      -sha256 -days 365 -subj '/CN=CC-Controller Lab CA' \
      -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
      -addext 'keyUsage=critical,keyCertSign,cRLSign'
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$scratch/server.key" 2>/dev/null
    openssl req -new -key "$scratch/server.key" -out "$scratch/server.csr" -subj '/CN=cc-lab.localhost'
    openssl x509 -req -in "$scratch/server.csr" -out "$scratch/server.crt" \
      -CA "$scratch/ca.crt" -CAkey "$scratch/ca.key" -set_serial "0x$(openssl rand -hex 16)" \
      -sha256 -days 365 -extfile <(printf '%s\n' \
        'basicConstraints=critical,CA:FALSE' \
        'keyUsage=critical,digitalSignature,keyEncipherment' \
        'extendedKeyUsage=serverAuth' \
        'subjectAltName=DNS:cc-lab.localhost,DNS:authentik.localhost')
    mkdir "$scratch/tls"
    mv "$scratch"/{ca.crt,server.crt,server.key} "$scratch/tls/"
    mv "$scratch/tls" .lab/
  fi

  echo 'Lab credentials: .env.lab'
  echo 'Lab trust certificate: .lab/tls/ca.crt'
  exit
fi

if [[ ! -f .env.lab || ! -f .lab/tls/ca.crt || ! -f .lab/tls/server.crt || ! -f .lab/tls/server.key ]]; then
  echo 'Run scripts/lab.sh init first.' >&2
  exit 1
fi

files=(-f compose.yaml -f compose.lab.yaml)
case "${1:-}" in
  --observability)
    files+=(-f compose.lab.observability.yaml)
    shift
    ;;
  --oidc)
    files+=(-f compose.lab.oidc.yaml)
    shift
    ;;
  *)
    files+=(-f compose.lab.observability.yaml -f compose.lab.oidc.yaml)
    ;;
esac
exec docker compose --project-name cc-controller-lab --env-file .env.lab "${files[@]}" "$@"
