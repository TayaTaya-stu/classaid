const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('classroomOverlay', {
  windowReady: kind => {
    const id = new URLSearchParams(globalThis.location.search).get('healthId')
    const ready=()=>ipcRenderer.send('overlay:window-ready',{kind,id})
    // The QR image has already decoded when this is called. Do not wait for an
    // animation frame from a hidden QR window before allowing it to be shown.
    if(kind==='qr')ready()
    else globalThis.requestAnimationFrame(ready)
  },
  audioDiagnostic: value => ipcRenderer.send('overlay:audio-diagnostic', value),
  windowProblem: code => ipcRenderer.send('overlay:window-problem', code),
  quitApp: () => ipcRenderer.invoke('overlay:quit-app'),
  getInitialState: () => ipcRenderer.invoke('overlay:get-initial-state'),
  detectLatest: (sessionId) => ipcRenderer.invoke('overlay:detect-latest', sessionId),
  start: (config) => ipcRenderer.invoke('overlay:start', config),
  updateSettings: (config) => ipcRenderer.invoke('overlay:update-settings', config),
  stop: () => ipcRenderer.invoke('overlay:stop'),
  test: () => ipcRenderer.invoke('overlay:test'),
  openScreen: (screenUrl) => ipcRenderer.invoke('overlay:open-screen', screenUrl),
  openAdmin: () => ipcRenderer.invoke('overlay:open-admin'),
  controlSession: (action, sessionId) => ipcRenderer.invoke('overlay:control-session', action, sessionId),
  configureConnection: (input) => ipcRenderer.invoke('overlay:configure-connection', input),
  checkAudio: (segment) => ipcRenderer.invoke('overlay:check-audio', segment),
  cancelAudioCheck: () => ipcRenderer.invoke('overlay:cancel-audio-check'),
  stopAudioCapture: () => ipcRenderer.invoke('overlay:stop-audio'),
  sendAudioSegments: (sessionId, segments) => ipcRenderer.invoke('overlay:send-audio-segments', sessionId, segments),
  onStopAudioCheck: (callback) => ipcRenderer.on('overlay:stop-audio-check', () => callback()),
  onStopAudio: (callback) => ipcRenderer.on('overlay:stop-audio', () => callback()),
  getEntryQr: (screenUrl, refresh = false) => ipcRenderer.invoke('overlay:get-entry-qr', screenUrl, refresh),
  showQr: (screenUrl, displayId) => ipcRenderer.invoke('overlay:show-qr', screenUrl, displayId),
  toggleQr: (screenUrl, displayId) => ipcRenderer.invoke('overlay:toggle-qr', screenUrl, displayId),
  hideQr: () => ipcRenderer.invoke('overlay:hide-qr'),
  onDisplays: (callback) => ipcRenderer.on('overlay:displays', (_event,value)=>callback(value)),
  onStatus: (callback) => ipcRenderer.on('overlay:status', (_event, value) => callback(value)),
  onPosts: (callback) => ipcRenderer.on('overlay:posts', (_event, value) => callback(value)),
  onEvents: (callback) => ipcRenderer.on('overlay:events', (_event, value) => callback(value)),
  onClear: (callback) => ipcRenderer.on('overlay:clear', () => callback()),
  onSetScreenUrl: (callback) => ipcRenderer.on('overlay:set-screen-url', (_event, value) => callback(value)),
  notifyRendered: (payload) => ipcRenderer.send('overlay:rendered', payload),
})
