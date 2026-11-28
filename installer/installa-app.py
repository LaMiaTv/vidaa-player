#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Installa il player come APP su una TV Hisense VIDAA (frecce e Indietro veri, niente manina).

Come funziona: per qualche minuto il computer fa da "DNS" per la TV. Quando la TV apre
vidaahub.com arriva a questo computer, che le mostra una pagina con il tasto "Installa".
Tutti gli altri indirizzi vengono girati a internet normalmente (1.1.1.1).
Solo libreria standard di Python 3 + il comando openssl (già presente su macOS).

Avvio (Mac, nel Terminale):   sudo python3 installa-app.py
Chiusura: Ctrl+C. Poi sulla TV rimettere il DNS su "Automatico" e riavviare la TV.
"""
import json, os, socket, socketserver, ssl, subprocess, sys, tempfile, threading
from http.server import BaseHTTPRequestHandler, HTTPServer

APP_NAME = "LaMiaTv"
APP_ID = "lamiatv_player"                       # identificativo interno sulla TV
APP_URL = "https://lamiatv.github.io/vidaa-player/"
ICON_URL = "https://lamiatv.github.io/vidaa-player/icon.png"
STORE_HOSTS = ("vidaahub.com", "www.vidaahub.com")
UPSTREAM_DNS = ("1.1.1.1", 53)


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("1.1.1.1", 53))
        return s.getsockname()[0]
    finally:
        s.close()


MY_IP = lan_ip()

# ------------------------------------------------------------------ DNS
def qname(data):
    """Nome richiesto e posizione di fine della domanda in un pacchetto DNS."""
    i, parts = 12, []
    while True:
        n = data[i]
        if n == 0:
            i += 1
            break
        parts.append(data[i + 1:i + 1 + n].decode("ascii", "ignore"))
        i += n + 1
    qtype = int.from_bytes(data[i:i + 2], "big")
    return ".".join(parts).lower(), qtype, i + 4


def answer_a(data, end, ip):
    tid = data[:2]
    flags = b"\x81\x80"                      # risposta, ricorsione disponibile, nessun errore
    counts = b"\x00\x01\x00\x01\x00\x00\x00\x00"
    question = data[12:end]
    ans = b"\xc0\x0c" + b"\x00\x01\x00\x01" + (60).to_bytes(4, "big") + b"\x00\x04" + socket.inet_aton(ip)
    return tid + flags + counts + question + ans


def answer_empty(data, end):
    return data[:2] + b"\x81\x80" + b"\x00\x01\x00\x00\x00\x00\x00\x00" + data[12:end]


class DNSHandler(socketserver.BaseRequestHandler):
    def handle(self):
        data, sock = self.request
        try:
            name, qtype, end = qname(data)
        except Exception:
            return
        if name in STORE_HOSTS:
            print("  [DNS] la TV cerca %s -> %s" % (name, MY_IP))
            reply = answer_a(data, end, MY_IP) if qtype == 1 else answer_empty(data, end)
            sock.sendto(reply, self.client_address)
            return
        # tutto il resto: chiediamo a internet e giriamo la risposta
        up = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        up.settimeout(4)
        try:
            up.sendto(data, UPSTREAM_DNS)
            reply, _ = up.recvfrom(4096)
            sock.sendto(reply, self.client_address)
        except Exception:
            pass
        finally:
            up.close()


class ThreadedUDP(socketserver.ThreadingMixIn, socketserver.UDPServer):
    allow_reuse_address = True
    daemon_threads = True


# ------------------------------------------------------------------ pagina di installazione
PAGE = r"""<!DOCTYPE html><html lang="it"><head><meta charset="utf-8">
<meta name="viewport" content="width=1280"><title>Installa __NAME__</title>
<style>
body{margin:0;background:#0d1117;color:#f0f3f6;font-family:Arial,sans-serif;font-size:30px;padding:50px 70px}
h1{font-size:52px;margin:0 0 20px}
button{font-size:38px;padding:22px 50px;margin:16px 20px 16px 0;border:0;border-radius:14px;background:#2ea043;color:#fff}
button.sec{background:#30363d}
button:focus{outline:6px solid #ffcc00}
#msg{margin-top:26px;min-height:50px;font-size:34px}
.ok{color:#7ee787}.ko{color:#ff8f8f}
#info{margin-top:30px;color:#8b98a8;font-size:22px;line-height:1.5}
img{width:160px;height:160px;float:right;border-radius:20px}
</style></head><body>
<img src="__ICON__" alt="">
<h1>Installa __NAME__ sulla TV</h1>
<div>Premi <b>Installa</b>. Poi: DNS della TV su "Automatico", riavvia la TV e trovi l'app in fondo all'elenco delle app.</div>
<button id="bn" onclick="installaNuovo()">Installa</button><button id="bi" class="sec" onclick="installa()">Metodo vecchio</button><button id="bu" class="sec" onclick="disinstalla()">Disinstalla</button>
<div id="msg"></div>
<div id="info"></div>
<script>
var APP_ID = "__ID__", APP_NAME = "__NAME__", APP_URL = "__URL__", ICON = "__ICON__";
function msg(t, ok) { var m = document.getElementById('msg'); m.textContent = t; m.className = ok ? 'ok' : 'ko'; }
function info() {
  var out = [];
  function get(fn) { try { return typeof window[fn] === 'function' ? String(window[fn]()) : '-'; } catch (e) { return 'errore'; } }
  out.push('Hisense_installApp: ' + (typeof window.Hisense_installApp) + ' · HiUtils_createRequest: ' + (typeof window.HiUtils_createRequest));
  out.push('Modello: ' + get('Hisense_GetModelName') + ' · Firmware: ' + get('Hisense_GetFirmWareVersion') + ' · Paese: ' + get('Hisense_GetCountryCode'));
  out.push('Pagina: ' + location.href);
  out.push(navigator.userAgent);
  document.getElementById('info').innerHTML = out.join('<br>');
  fetch('/log?' + encodeURIComponent(out.join(' | '))).catch(function(){});
}
function refreshApps() {
  try {
    var m = JSON.stringify({ msgType: 'appControl', action: 'updateAppState', event: 'AllAppsUpdate', appId: APP_ID + 'debug' });
    var omi = window.omi_platform || window.opera_omi;
    if (omi && omi.sendPlatformMessage) omi.sendPlatformMessage(m);
  } catch (e) {}
}
function installa() {
  if (typeof window.Hisense_installApp !== 'function') {
    msg('Questa TV non permette l\'installazione da qui (Hisense_installApp assente). Prova ad aprire la pagina con https:// invece di http:// o viceversa.', false);
    return;
  }
  msg('Installazione in corso…', true);
  try {
    window.Hisense_installApp(APP_ID + 'debug', APP_NAME, ICON, ICON, ICON, APP_URL, 'store', function (status) {
      if (status) { msg('La TV ha risposto con un errore (' + status + ').', false); }
      else { msg('Installata! Ora: DNS della TV su Automatico, poi riavvia la TV.', true); refreshApps(); }
      fetch('/log?' + encodeURIComponent('install status=' + status)).catch(function(){});
    });
  } catch (e) { msg('Errore: ' + e.message, false); }
}
// Metodo per firmware recenti (idea dal progetto vidaa-edge, licenza MIT): si aggiunge
// l'app all'elenco websdk/Appinfo.json della TV. Prima si salva una copia sul computer.
var APPINFO = { path: 'websdk/Appinfo.json', mode: 6 };
function leggiElenco() {
  var r = window.HiUtils_createRequest('fileRead', APPINFO);
  if (!r || !r.ret) return null;
  return r.msg;
}
function backup(txt, cb) {
  var x = new XMLHttpRequest();
  x.open('POST', '/backup', true);
  x.onreadystatechange = function () { if (x.readyState === 4) cb(x.status === 200); };
  x.send(txt);
}
function oggi() { return new Date().toISOString().split('T')[0]; }
function installaNuovo() {
  if (typeof window.HiUtils_createRequest !== 'function') {
    msg('Metodo nuovo non disponibile su questa TV: provo il metodo vecchio.', false);
    installa(); return;
  }
  var txt;
  try { txt = leggiElenco(); } catch (e) { msg('Lettura elenco app fallita: ' + e.message, false); return; }
  var data;
  if (txt === null) { data = { AppInfo: [] }; txt = ''; }
  else { try { data = JSON.parse(txt); } catch (e) { msg('Elenco app illeggibile: non tocco niente.', false); return; } }
  if (!data || Object.prototype.toString.call(data.AppInfo) !== '[object Array]') { msg('Elenco app in formato inatteso: non tocco niente.', false); log('appinfo inatteso: ' + txt.slice(0, 300)); return; }
  log('appinfo letto: ' + (txt ? data.AppInfo.length + ' app' : 'vuoto'));
  backup(txt || '{"AppInfo":[]}', function (ok) {
    if (!ok) { msg('Non riesco a salvare la copia di sicurezza sul computer: mi fermo.', false); return; }
    var app = { Id: APP_ID, AppName: APP_NAME, Title: APP_NAME, URL: APP_URL, StartCommand: APP_URL,
      IconURL: ICON, Icon_96: ICON, Image: ICON, Thumb: ICON, Type: 'Browser', InstallTime: oggi(),
      RunTimes: 0, StoreType: 'custom', PreInstall: false };
    var i, found = -1;
    for (i = 0; i < data.AppInfo.length; i++) if (data.AppInfo[i].Id === APP_ID) found = i;
    if (found >= 0) data.AppInfo[found] = app; else data.AppInfo.push(app);
    try {
      var r = window.HiUtils_createRequest('fileWrite', { path: APPINFO.path, mode: APPINFO.mode, writedata: JSON.stringify(data) });
      log('fileWrite ret=' + (r && r.ret) + ' msg=' + (r && r.msg));
      if (r && r.ret) msg('Installata (metodo nuovo)! DNS su Automatico, poi stacca la spina della TV 20 secondi.', true);
      else msg('La TV ha rifiutato la scrittura: ' + (r && r.msg), false);
    } catch (e) { msg('Errore: ' + e.message, false); }
  });
}
function log(t) { fetch('/log?' + encodeURIComponent(t)).catch(function(){}); }
function disinstallaNuovo() {
  var txt = leggiElenco(); if (!txt) return false;
  var data = JSON.parse(txt), keep = [], i;
  for (i = 0; i < data.AppInfo.length; i++) if (data.AppInfo[i].Id !== APP_ID) keep.push(data.AppInfo[i]);
  if (keep.length === data.AppInfo.length) return false;
  data.AppInfo = keep;
  var r = window.HiUtils_createRequest('fileWrite', { path: APPINFO.path, mode: APPINFO.mode, writedata: JSON.stringify(data) });
  log('uninstall fileWrite ret=' + (r && r.ret));
  return r && r.ret;
}
function disinstalla() {
  try { if (typeof window.HiUtils_createRequest === 'function' && disinstallaNuovo()) { msg('Tolta (metodo nuovo). Riavvia la TV.', true); return; } } catch (e) { log('uninstall nuovo errore ' + e.message); }
  if (typeof window.Hisense_uninstallApp !== 'function') { msg('Funzione di disinstallazione assente.', false); return; }
  try {
    window.Hisense_uninstallApp(APP_ID + 'debug', function (status) {
      msg(status ? 'Disinstallata. Riavvia la TV.' : 'Disinstallazione: risposta ' + status, true); refreshApps();
    });
  } catch (e) { msg('Errore: ' + e.message, false); }
}
info();
document.getElementById('bn').focus();
</script></body></html>"""
PAGE = (PAGE.replace("__NAME__", APP_NAME).replace("__ID__", APP_ID)
        .replace("__URL__", APP_URL).replace("__ICON__", ICON_URL)).encode("utf-8")


class Web(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/log?"):
            from urllib.parse import unquote
            print("  [TV] " + unquote(self.path[5:]))
            self.send_response(204)
            self.end_headers()
            return
        print("  [WEB] la TV ha aperto %s%s%s" % ("https://" if isinstance(self.connection, ssl.SSLSocket) else "http://",
                                             self.headers.get("Host", ""), self.path))
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(PAGE)))
        self.end_headers()
        self.wfile.write(PAGE)

    def do_POST(self):
        if self.path != "/backup":
            self.send_response(404); self.end_headers(); return
        n = int(self.headers.get("Content-Length", "0") or 0)
        body = self.rfile.read(n)
        import time
        name = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Appinfo-copia-%s.json" % time.strftime("%Y%m%d-%H%M%S"))
        with open(name, "wb") as f:
            f.write(body)
        print("  [COPIA] elenco app della TV salvato in %s (%d byte)" % (name, len(body)))
        self.send_response(200); self.send_header("Content-Length", "0"); self.end_headers()

    def log_message(self, *a):
        pass


class ThreadedHTTP(socketserver.ThreadingMixIn, HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def make_cert(folder):
    key = os.path.join(folder, "key.pem")
    crt = os.path.join(folder, "cert.pem")
    cfg = os.path.join(folder, "openssl.cnf")
    with open(cfg, "w") as f:
        f.write("[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=vidaahub.com\n"
                "[ext]\nsubjectAltName=DNS:vidaahub.com,DNS:www.vidaahub.com\n")
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30",
                    "-keyout", key, "-out", crt, "-config", cfg],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return crt, key


def main():
    if hasattr(os, "geteuid") and os.geteuid() != 0:
        print("Va avviato con sudo:  sudo python3 " + sys.argv[0])
        sys.exit(1)
    tmp = tempfile.mkdtemp(prefix="vidaa-")
    servers = []
    try:
        dns = ThreadedUDP(("0.0.0.0", 53), DNSHandler)
        servers.append(dns)
        http = ThreadedHTTP(("0.0.0.0", 80), Web)
        servers.append(http)
        https = ThreadedHTTP(("0.0.0.0", 443), Web)
        crt, key = make_cert(tmp)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(crt, key)
        https.socket = ctx.wrap_socket(https.socket, server_side=True)
        servers.append(https)
    except OSError as e:
        print("Non riesco ad aprire le porte 53/80/443: %s" % e)
        print("Chiudi altri programmi che le usano (es. server web, VPN) e riprova.")
        sys.exit(1)
    for s in servers:
        threading.Thread(target=s.serve_forever, daemon=True).start()

    print("")
    print("=" * 62)
    print("  PRONTO.  Indirizzo di questo computer:  %s" % MY_IP)
    print("=" * 62)
    print("  Sulla TV:")
    print("   1. Impostazioni > Rete > Configurazione rete: DNS manuale = %s" % MY_IP)
    print("   2. Apri il browser e vai su   https://vidaahub.com")
    print("      (se avvisa che il certificato non è valido: continua lo stesso;")
    print("       se non si apre prova   http://vidaahub.com )")
    print("   3. Premi INSTALLA")
    print("   4. Rimetti il DNS su Automatico e riavvia la TV")
    print("  Qui sotto vedrai cosa fa la TV.  Per chiudere: Ctrl+C")
    print("")
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        print("\nChiuso. Ricorda: DNS della TV su Automatico.")


if __name__ == "__main__":
    main()
