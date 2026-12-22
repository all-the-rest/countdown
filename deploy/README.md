# Countdown-Deployment

Der Stack wird aus diesem Repository heraus verwaltet: `deploy/deploy.sh`
synchronisiert die Compose-Datei auf den Host und rollt sie dort per
`docker compose up -d --wait` aus. Portainer ist nicht mehr Teil des Wegs.
Hintergrund und Migration: `strato-vps/docs/plans/portainer-exit.md`.

## Zielbild

| Punkt | Wert |
|---|---|
| Image | `ghcr.io/all-the-rest/countdown:${DEPLOY_IMAGE_TAG:-latest}` (Default `latest`) |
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

## Automatischer Deploy (OIDC)

`.github/workflows/deploy.yml` deployt den Stack ohne SSH-Key: Ein Push auf
`main`, der `deploy/docker-compose.yml` oder den Workflow selbst ändert (oder
ein manueller `workflow_dispatch` auf `main`), holt sich ein kurzlebiges
OIDC-Token von GitHub (`audience=deploy-vps`) und schickt es als Bearer-Token an
`POST $DEPLOY_URL/v1/deploy` mit dem Body `{"stack": "all-the-rest_countdown"}`. Der
`deploy-agent` auf dem Host prüft die Claims (Repository gegen seine
Allowlist, `ref` = `refs/heads/main`, `workflow_ref` aus diesem Repo auf
`main`), holt die Compose-Datei aus dem Host-Mirror und führt
`docker compose pull` + `up -d --wait` aus. Das Image selbst baut weiterhin
`build.yml` und pusht es nach GHCR.

Bekannte Grenze: Ein push-getriggerter Lauf läuft parallel zu `build.yml` und
rollt nur die Compose-Änderung aus – das passende Image kann daher einen
Moment später kommen; Watchtower zieht es innerhalb einer Stunde nach.
App-only-Pushes lösen ihn nicht aus, und ein Rollback ist über
`compose.yaml.bak-<ts>` auf dem Host oder den `sha-<short>`-Tag in GHCR möglich.

Für einen deterministischen Rollout gibt es `workflow_dispatch` mit dem Input
`image_tag`: Der Agent setzt ihn beim Deploy als `DEPLOY_IMAGE_TAG` (die
Compose-Datei nutzt `image: …:${DEPLOY_IMAGE_TAG:-latest}`), sodass ein
Deploy-Lauf unabhängig vom Image-Build mit einer bestimmten Variante startbar
ist. Ohne Input bleibt es bei `latest`; die Host-`.env` wird dafür nicht
gebraucht und nicht verändert. Der Pin ist bewusst temporär: Ein späterer
manueller `deploy.sh`-Lauf löst wieder auf `latest` auf, und Watchtower zieht
sha-gepinnte Container nicht nach.

Voraussetzungen:

- der `deploy-agent` läuft auf dem Host und ist per HTTPS erreichbar,
- die Repository-Variable `DEPLOY_URL` ist gesetzt – ohne sie überspringt der
  Job den Deploy still (`if: vars.DEPLOY_URL != ''`),
- in der Host-Allowlist (`/etc/deploy-agent/allowed.repos`) ist
  `all-the-rest/countdown` freigeschaltet (die Allowlist führt `all-the-rest/*`;
  der Stack-Name wird als `all-the-rest_countdown` abgeleitet).

`deploy/deploy.sh` bleibt für manuelle Läufe zuständig; die Host-`.env` wird
weiterhin ausschließlich manuell auf dem Host gepflegt.

## Netzwerk und Caddy

Der Container hängt am externen Docker-Netz `webnet` und hat dort die feste IP
`172.18.0.55`. Caddy läuft im selben Netz und proxyt
`countdown.all-the.rest` auf `countdown:3000`; der Containername löst im Netz
auf die statische IP auf. Ein Host-Port wird nicht veröffentlicht: der Dienst
ist ausschließlich über `webnet` erreichbar, nach außen geht nur Caddy.

## CI/CD

Ein Push auf `main` baut nach grünen Tests das Image und pusht es nach GHCR
(`.github/workflows/build.yml`). Das Skript rollt Compose-Änderungen aus; ein
Image-Pull oder -Build ist nicht Bestandteil des Deploy-Skripts.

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
