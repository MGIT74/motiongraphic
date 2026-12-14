// Pont minimal et sûr entre l'application et le Studio (aucun accès Node exposé).
"use strict";
const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("mgsDesktop", {
  isDesktop: true,
  platform: process.platform,
  arch: process.arch,
});
