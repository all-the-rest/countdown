# Countdown-Deployment

Der Stack wird aus diesem Repository heraus verwaltet: `deploy/deploy.sh`
synchronisiert die Compose-Datei auf den Host und rollt sie dort per
`docker compose up -d --wait` aus. Portainer ist nicht mehr Teil des Wegs.
Hintergrund und Migration: `strato-vps/docs/plans/portainer-exit.md`.

## Zielbild

| Punkt | Wert |
|---|---|
| Image | `ghcr.io/all-the-rest/countdown:${DEPLOY_IMAGE_TAG:-latest}` (Auto-Deploy setzt exakt `sha-<short>`, Default `latest` nur für manuelle Läufe) |
| Stack-Verzeichnis (Host) | `/opt/stacks/all-the-rest_countdown` |
| Compose-Projektname | `all-the-rest_countdown` (`<owner>_<repo>`, wie der deploy-agent ihn ableitet) |
| Compose-Datei (Host) | `/opt/stacks/all-the-rest_countdown/compose.yaml` |
| Secret-Datei (Host) | `/opt/stacks/all-the-rest_countdown/.env`, `root:root 0600` |
| Docker-Netz | `webnet` (extern, vom Proxy-Stack angelegt) |
| Statische IP | `172.18.0.55` |
| Caddy | `countdown.all-the.rest` → `countdown:3000` (Container-IP `172.18.0.55`) |
| Host-Port | keiner — der Dienst ist nur über `webnet` erreichbar |

## Voraussetzungen

- Docker mit Compose-Plugin auf dem Host, `root`-SSH-Zugang zu
  `root@reisinger.pictures` per Key (`BatchMode`, keine Passwort-Abfrage).
- `rsync` lokal und auf dem Host.
- Das externe Netz `webnet` existiert (Proxy-Stack läuft) und die IP
  `172.18.0.55` ist frei.
- Das Stack-Verzeichnis `/opt/stacks/all-the-rest_countdown` existiert. Es wird
  **nicht** vom Skript angelegt.

## Deploy

```bash
cd deploy
./deploy.sh --dry-run   # zeigt nur die geplanten Befehle, keine Verbindung
./deploy.sh             # rsync + docker compose up -d --wait
```

Was das Skript tut:

1. prüft, ob `deploy/docker-compose.yml` lokal vorhanden ist,
2. prüft per SSH, ob `/opt/stacks/all-the-rest_countdown` auf dem Host existiert,
3. überträgt **ausschließlich** `deploy/docker-compose.yml` per `rsync` nach
   `/opt/stacks/all-the-rest_countdown/compose.yaml`,
4. führt auf dem Host `docker compose -f /opt/stacks/all-the-rest_countdown/compose.yaml up -d --wait` aus.

Was es bewusst nicht tut:

- kein `docker compose down`, kein `--build`, kein `pull` — laufende Container
  werden nur ersetzt, wenn sich die Service-Definition geändert hat,
- keine `.env` anfassen: die Host-Datei wird weder aus dem Repo erzeugt noch
  überschrieben noch mit-synchronisiert (sie bleibt die einzige Secret-Kopie und
  liegt nicht im Git),
- keine weiteren Dateien übertragen (kein `--delete`, kein Verzeichnis-Sync).

Die SSH-Verbindung nutzt einen ControlMaster
(`ControlMaster=auto`, `ControlPath=/tmp/ssh-sync-%r@%h:%p`,
`ControlPersist=60`), analog zu `caddyfile/sync.sh`. Dadurch teilen sich
Vorab-Prüfung, `rsync` und der Compose-Aufruf eine Verbindung.

## Automatischer Deploy (OIDC, strikt seriell)

Die Kette ist zwingend nacheinander verdrahtet – kein Schritt startet, bevor
der vorherige erfolgreich abgeschlossen ist:

1. **Grüne CI auf dem exakten Commit** (`.github/workflows/build.yml`): `test`,
   `e2e` und `gates` (Agent-Rules via Ratchet, Kopie von `agent-gates.yml`)
   müssen alle grün sein. `concurrency.cancel-in-progress: false` verhindert,
   dass ein Lauf mitten im Tag-Push abgebrochen wird.
2. **Image-Build und -Push** (`build-and-push` in `build.yml`, `needs: [test,
   e2e, gates]`): pusht `ghcr.io/all-the-rest/countdown` mit dem
   unveränderlichen, deterministischen Tag `sha-<7>` aus `github.sha`.
   `latest` wird nur auf dem Default-Branch gesetzt.
3. **Deploy des exakten Tags** (`.github/workflows/auto-deploy.yml` →
   `.github/workflows/deploy.yml`): `auto-deploy.yml` läuft per `workflow_run`
   erst bei `conclusion == 'success'`, `event == 'push'` und
   `head_branch == 'main'` von „Build and Push“. Es leitet `sha-<head_sha:0:7}`
   ab, prüft per `gh api repos/$GITHUB_REPOSITORY/commits/main`, dass `main`
   noch auf genau diesem Commit steht (sonst wird das veraltete Tag übersprungen),
   verifiziert den GHCR-Manifest-Head (HTTP 200) und startet erst dann
   `gh workflow run deploy.yml -f image_tag="$TAG"`.

`deploy.yml` hat **keinen Push-Trigger** mehr und verlangt ein `image_tag`
(Validierung gegen die Docker-Tag-Grammatik, ≤ 128 Zeichen, alphanumerischer
Anfang, kein Zeilenumbruch). Es holt ein kurzlebiges OIDC-Token von GitHub
(`audience=deploy-vps`) und POSTet es als Bearer-Token an
`POST $DEPLOY_URL/v1/deploy` mit dem Body
`{"stack": "all-the-rest_countdown", "image_tag": "sha-<7>"}`; nur HTTP 204
gilt als Erfolg (`--max-time 600`, bewusst kein `--retry`). Der `deploy-agent`
auf dem Host prüft die Claims (Repository gegen seine
Allowlist, `ref` = `refs/heads/main`, `workflow_ref` aus diesem Repo auf
`main`), holt die Compose-Datei aus dem Host-Mirror und führt
`docker compose pull` + `up -d --wait` aus. Der Agent setzt `DEPLOY_IMAGE_TAG`
aus dem Request, die Compose-Datei nutzt `image: …:${DEPLOY_IMAGE_TAG:-latest}`.

Für einen bewussten Rollback bleibt `workflow_dispatch` auf `main` mit
explizitem `image_tag` (z. B. `sha-1234567`) erhalten; die Host-`.env` wird
dafür nicht gebraucht und nicht verändert.

Voraussetzungen:

- der `deploy-agent` läuft auf dem Host und ist per HTTPS erreichbar,
- die Repository-Variable `DEPLOY_URL` ist gesetzt – ohne sie überspringt der
  Job den Deploy still (`if: vars.DEPLOY_URL != ''`),
- in der Host-Allowlist (`/etc/deploy-agent/allowed.repos`) ist
  `all-the-rest/countdown` freigeschaltet (die Allowlist führt `all-the-rest/*`;
  der Stack-Name wird als `all-the-rest_countdown` abgeleitet),
- das GHCR-Paket ist öffentlich pullbar (der Host pullt anonym).

`deploy/deploy.sh` bleibt für manuelle Läufe zuständig; die Host-`.env` wird
weiterhin ausschließlich auf dem Host gepflegt.

## Netzwerk und Caddy

Der Container hängt am externen Docker-Netz `webnet` und hat dort die feste IP
`172.18.0.55`. Caddy läuft im selben Netz und proxyt
`countdown.all-the.rest` auf `countdown:3000`; der Containername löst im Netz
auf die statische IP auf. Ein Host-Port wird nicht veröffentlicht: der Dienst
ist ausschließlich über `webnet` erreichbar, nach außen geht nur Caddy.

## CI/CD

Ein Push auf `main` durchläuft strikt seriell: grüne CI (`test`, `e2e`, `gates`)
→ Image-Build und -Push nach GHCR mit `sha-<7>` (`.github/workflows/build.yml`)
→ `workflow_run`-Dispatch mit genau diesem Tag (`.github/workflows/auto-deploy.yml`)
→ OIDC-Deploy (`.github/workflows/deploy.yml`). Ein Image-Pull oder -Build ist
nicht Bestandteil des Deploy-Skripts.

Verifizierter End-to-End-Lauf der Kette (Issue #24) auf Commit `d310f32`:
Build `52023513770` (success) → Auto-Deploy `52023810085` (success) →
Deploy `52023828103` (success), Image-Tag `sha-d310f32` aus `github.sha`,
alle Gates (lint, typecheck, Vitest 263/263, E2E, Ratchet 6/6) grün.

## Umgebung

| Variable | Default | Beschreibung |
|---|---|---|
| `NODE_ENV` | `production` | Node-Umgebung, direkt in der Compose-Datei gesetzt |

Weitere Variablen gibt es derzeit nicht; die hostseitige `.env` kann daher leer
bleiben. Sie wird ausschließlich auf dem Host gepflegt und nie aus dem Repo
erzeugt, überschrieben oder mit-synchronisiert.

## Fehlersuche

```bash
ssh root@reisinger.pictures 'docker compose -p all-the-rest_countdown -f /opt/stacks/all-the-rest_countdown/compose.yaml ps'
ssh root@reisinger.pictures 'docker compose -p all-the-rest_countdown -f /opt/stacks/all-the-rest_countdown/compose.yaml logs -f countdown'
curl -fsS https://countdown.all-the.rest/ >/dev/null && echo OK
```
