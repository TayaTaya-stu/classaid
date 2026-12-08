// Loads before capture/control scripts so their failure cannot leave an active UI.
;(function () {
  let timer
  function show(failed, message) {
    const panel = document.getElementById('startupPanel')
    if (!panel) return
    panel.hidden = false
    document.getElementById('startupTitle').textContent = failed ? '準備を完了できませんでした' : '起動準備中…'
    document.getElementById('startupMessage').textContent = message
    document.getElementById('btnStartupRetry').hidden = !failed
    const operations = document.getElementById('appOperations')
    if (operations) operations.disabled = true
  }
  function fail() {
    clearTimeout(timer)
    show(true, '操作画面を読み直してください。サーバーの授業は終了しません。')
    window.classroomOverlay?.windowProblem?.('script')
  }
  window.SupporTalkStartup = {
    waiting() { show(false, '操作画面と授業情報を確認しています。準備が終わるまでお待ちください。') },
    failed(message) { clearTimeout(timer); show(true, message) },
    ready() {
      clearTimeout(timer)
      document.getElementById('startupPanel').hidden = true
      document.getElementById('appOperations').disabled = false
    },
  }
  document.getElementById('btnStartupRetry').addEventListener('click', () => window.location.reload())
  window.addEventListener('error', fail)
  timer = setTimeout(() => {
    show(true, '準備に時間がかかっています。接続設定を確認するか、操作画面を読み直してください。')
  }, 45000)
})()
