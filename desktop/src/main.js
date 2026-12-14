// MotionGraphic Studio — application Mac (prototype, étape 1).
// Ouvre le Studio en ligne dans une vraie fenêtre d'application : compte et projets
// synchronisés avec la version web. Rendu local, 4K et MCP local viendront aux étapes suivantes.
"use strict";

const { app, BrowserWindow, Menu, shell, session, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const STUDIO_ORIGIN = "https://studio.motiongraphic.si";
const START_URL = process.env.MGS_STUDIO_URL || `${STUDIO_ORIGIN}/studio`;
const APP_NAME = "MotionGraphic Studio";

app.setName(APP_NAME);

// Une seule instance : un second lancement ramène la fenêtre existante au premier plan.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

/** @type {BrowserWindow | null} */
let mainWindow = null;

// --- Taille et position de la fenêtre mémorisées entre deux lancements ---
const stateFile = () => path.join(app.getPath("userData"), "window-state.json");
function readWindowState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), "utf8"));
    if (Number.isFinite(s.width) && Number.isFinite(s.height)) return s;
  } catch {}
  return { width: 1440, height: 900 };
}
function saveWindowState(win) {
  try {
    const b = win.getNormalBounds();
    fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch {}
}

/** Adresse du Studio (même origine) : s'ouvre dans l'application ; le reste, dans le navigateur. */
function isStudioUrl(url) {
  try {
    return new URL(url).origin === new URL(START_URL).origin;
  } catch {
    return false;
  }
}

function offlinePage(reason) {
  const html = `<!doctype html><html lang="fr"><meta charset="utf-8"><title>${APP_NAME}</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#0a0a0a;color:#f5f5f7;font:15px -apple-system,Helvetica,Arial,sans-serif}
main{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;-webkit-app-region:drag}
h1{font-size:28px;margin:0 0 10px;letter-spacing:-.02em}p{color:#9a9aa6;max-width:420px;line-height:1.5;margin:0 0 28px}
a{-webkit-app-region:no-drag;background:#0a84ff;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600}</style>
<main><h1>Connexion impossible</h1><p>Le Studio n’a pas pu se charger. Vérifiez votre connexion internet puis réessayez.</p>
<a href="${START_URL}">Réessayer</a><p style="margin-top:22px;font-size:12px">${String(reason || "").replace(/[<>&]/g, "")}</p></main></html>`;
  return "data:text/html;charset=utf-8," + encodeURIComponent(html);
}

function createWindow() {
  const state = readWindowState();
  const win = new BrowserWindow({
    ...state,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: APP_NAME,
    backgroundColor: "#000000",
    // Barre de titre standard macOS : les boutons de fenêtre ne chevauchent pas la barre du Studio.
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (state.maximized) win.maximize();

  // Signale au Studio qu'il tourne dans l'application (pour les fonctions bureau à venir).
  win.webContents.setUserAgent(`${win.webContents.getUserAgent()} MotionGraphicStudioDesktop/${app.getVersion()}`);

  win.once("ready-to-show", () => win.show());
  win.on("close", () => saveWindowState(win));

  // Liens : le Studio reste dans l'application, le reste (site, réseaux, docs) s'ouvre dans le navigateur.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isStudioUrl(url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: { backgroundColor: "#000000", width: 1280, height: 800 },
      };
    }
    if (/^https?:|^mailto:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith("data:") || isStudioUrl(url)) return;
    event.preventDefault();
    if (/^https?:|^mailto:/.test(url)) shell.openExternal(url);
  });

  // Hors ligne ou serveur injoignable : page claire avec bouton Réessayer.
  win.webContents.on("did-fail-load", (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* navigation annulée */) return;
    win.loadURL(offlinePage(`${description} (${code})`));
  });

  win.loadURL(START_URL);
  return win;
}

// Exports MP4 et autres fichiers : enregistrés dans Téléchargements, avec le Finder à la fin.
function setupDownloads() {
  session.defaultSession.on("will-download", (_event, item) => {
    const target = path.join(app.getPath("downloads"), item.getFilename());
    item.setSavePath(target);
    item.once("done", (_e, state) => {
      if (state === "completed") shell.showItemInFolder(target);
      else if (state === "interrupted" && mainWindow) {
        dialog.showMessageBox(mainWindow, { type: "warning", message: "Le téléchargement a été interrompu.", detail: item.getFilename() });
      }
    });
  });
}

// Pas de caméra, micro ni géolocalisation : le Studio n'en a pas besoin.
function setupPermissions() {
  const allowed = new Set(["clipboard-read", "clipboard-sanitized-write", "fullscreen", "notifications"]);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const template = [
    ...(isMac
      ? [{
          label: APP_NAME,
          submenu: [
            { role: "about", label: `À propos de ${APP_NAME}` },
            { type: "separator" },
            { role: "hide", label: `Masquer ${APP_NAME}` },
            { role: "hideOthers", label: "Masquer les autres" },
            { role: "unhide", label: "Tout afficher" },
            { type: "separator" },
            { role: "quit", label: `Quitter ${APP_NAME}` },
          ],
        }]
      : []),
    {
      label: "Fichier",
      submenu: [
        { label: "Mes projets", accelerator: "CmdOrCtrl+Shift+H", click: () => mainWindow && mainWindow.loadURL(START_URL) },
        { type: "separator" },
        isMac ? { role: "close", label: "Fermer la fenêtre" } : { role: "quit", label: "Quitter" },
      ],
    },
    {
      label: "Édition",
      submenu: [
        { role: "undo", label: "Annuler" },
        { role: "redo", label: "Rétablir" },
        { type: "separator" },
        { role: "cut", label: "Couper" },
        { role: "copy", label: "Copier" },
        { role: "paste", label: "Coller" },
        { role: "pasteAndMatchStyle", label: "Coller sans mise en forme" },
        { role: "delete", label: "Supprimer" },
        { role: "selectAll", label: "Tout sélectionner" },
      ],
    },
    {
      label: "Présentation",
      submenu: [
        { role: "reload", label: "Recharger" },
        { role: "forceReload", label: "Forcer le rechargement" },
        { type: "separator" },
        { role: "resetZoom", label: "Taille réelle" },
        { role: "zoomIn", label: "Zoom avant" },
        { role: "zoomOut", label: "Zoom arrière" },
        { type: "separator" },
        { role: "togglefullscreen", label: "Plein écran" },
        { type: "separator" },
        { role: "toggleDevTools", label: "Outils de développement" },
      ],
    },
    {
      label: "Fenêtre",
      submenu: [
        { role: "minimize", label: "Réduire" },
        { role: "zoom", label: "Agrandir" },
        ...(isMac ? [{ type: "separator" }, { role: "front", label: "Tout ramener au premier plan" }] : []),
      ],
    },
    {
      label: "Aide",
      submenu: [
        { label: "motiongraphic.si", click: () => shell.openExternal("https://motiongraphic.si") },
        { label: "Galerie Studio + Claude", click: () => shell.openExternal("https://motiongraphic.si/#galerie") },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(() => {
  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion(),
    copyright: "© MotionGraphic",
    credits: "Prototype Mac — le Studio MotionGraphic dans une application.",
  });
  setupDownloads();
  setupPermissions();
  buildMenu();
  mainWindow = createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
