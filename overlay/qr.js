const params = new URLSearchParams(window.location.search)
const qrUrl = params.get('qrUrl') || ''
const entryUrl = params.get('entryUrl') || ''

document.getElementById('entryUrl').textContent = entryUrl
const image=document.getElementById('qr')
const status = document.getElementById('qrStatus')
const retry = document.getElementById('retryQr')
let imageTimer
function failedQr(code) {
  clearTimeout(imageTimer)
  status.hidden = false
  status.textContent = 'QRを表示できませんでした。再試行してください。'
  retry.hidden = false
  window.classroomOverlay?.windowProblem?.(code)
}
image.onerror = () => failedQr('qr-image')
image.onload = () => {
  if (!image.naturalWidth) { failedQr('qr-image'); return }
  clearTimeout(imageTimer)
  status.hidden = true
  retry.hidden = true
  fitQr()
  window.classroomOverlay?.windowReady?.('qr')
}
function loadQr() {
  clearTimeout(imageTimer)
  status.hidden = false
  status.textContent = 'QRコードを準備中…'
  retry.hidden = true
  imageTimer = setTimeout(() => failedQr('qr-timeout'), 15000)
  image.src = qrUrl
}
retry.addEventListener('click', loadQr)
loadQr()
document.getElementById('qr').title = entryUrl
document.getElementById('hide').addEventListener('click', () => {
  void window.classroomOverlay.hideQr()
})

function fitQr(){
  const main=document.querySelector('main')
  const fixed=['header','#entryUrl','#cameraHint','#resizeHint','#qrStatus','#retryQr'].reduce((sum,selector)=>sum+document.querySelector(selector).getBoundingClientRect().height,0)
  const size=Math.max(32,Math.min(main.clientWidth-24,main.clientHeight-fixed-48))
  main.style.setProperty('--qr-size',`${Math.floor(size)}px`)
}
new ResizeObserver(fitQr).observe(document.querySelector('main'))
image.addEventListener('load',fitQr)
fitQr()
