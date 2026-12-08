// Shared Wall startAudioReference adapted to automatic background submission.
// Each 6s segment is a complete MediaRecorder file; never split a WebM stream.
class SupporTalkAudioReference {
  constructor({ send, onState, onSaved, onLevel, onInput, onDiagnostic, encode, mediaDevices, Recorder, AudioContextClass } = {}) {
    this.send = send
    this.onLevel = onLevel || (() => {})
    this.onInput = onInput || (() => {})
    this.onDiagnostic = onDiagnostic || (() => {})
    this.AudioContextClass = AudioContextClass || globalThis.AudioContext || globalThis.webkitAudioContext
    this.onState = onState || (() => {})
    this.onSaved = onSaved || (() => {})
    this.encode = encode || ((blob) => new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1])
      reader.onerror = reject
      reader.readAsDataURL(blob)
    }))
    this.mediaDevices = mediaDevices || globalThis.navigator?.mediaDevices
    this.Recorder = Recorder || globalThis.MediaRecorder
    this.run = null
    this.generation = 0
  }
  stop() {
    this.generation += 1
    const run = this.run
    this.run = null
    if (run) {
      run.cancelResume?.()
      clearTimeout(run.retryTimer); clearTimeout(run.resumeTimer); clearInterval(run.meterTimer)
      if (run.context) void run.context.close().catch(() => {})
      this.onDiagnostic({ code: 'capture-stop' })
      clearTimeout(run.segmentTimer); clearTimeout(run.deadlineTimer); clearInterval(run.purgeTimer)
      run.chunks = []
      if (run.recorder) {
        run.recorder.onstop = null; run.recorder.ondataavailable = null; run.recorder.onerror = null
        try { if (run.recorder.state === 'recording') run.recorder.stop() } catch {}
      }
      run.stream?.getTracks().forEach(track => track.stop())
    }
    this.onLevel(0)
    this.onState('stopped')
  }
  async start(sessionId, expiresAt) {
    this.stop()
    const generation = this.generation
    if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) throw new Error('授業の終了時刻を確認してください。')
    if (!this.mediaDevices?.getUserMedia || !this.Recorder || !this.AudioContextClass) throw new Error('マイクの取得に対応していません。')
    this.onState('starting')
    let permissionTimer
    let stream
    try {
      stream=await new Promise((resolve,reject)=>{
        permissionTimer=setTimeout(()=>{if(generation===this.generation)this.stop();reject(new Error('マイク許可を確認できません。許可してから再試行してください。'))},30000)
        this.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}}).then(value=>{
          if(generation!==this.generation||Date.now()>=expiresAt){value.getTracks().forEach(track=>track.stop());resolve(null)}else resolve(value)
        },reject)
      })
    } catch(error){this.onDiagnostic({code: error.name === 'NotFoundError' ? 'device-missing' : error.name === 'NotAllowedError' ? 'permission-denied' : 'capture-error'});this.onState('error',error.message);throw error}
    finally{clearTimeout(permissionTimer)}
    if(!stream)return false
    if (generation !== this.generation || Date.now() >= expiresAt) { stream.getTracks().forEach(track => track.stop()); return false }
    const run = { sessionId, expiresAt, stream, chunks: [], serial: 0, sending: false }
    this.run = run
    const active = () => this.run === run && Date.now() < run.expiresAt
    const deviceLabel = String(stream.getTracks()[0]?.label || '既定のマイク').slice(0, 120)
    this.onInput({ kind: 'source', deviceLabel })
    this.onDiagnostic({ code: 'capture-start' })
    const fail = () => { if (this.run === run) { this.stop(); this.onState('error', 'マイク接続を確認して再試行してください。') } }
    stream.getTracks().forEach(track => track.addEventListener('ended', fail, { once: true }))
    const preferred = ['audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus'].find(type => this.Recorder.isTypeSupported(type))
    const recordSegment = () => {
      if (!active()) { this.stop(); return }
      const parts = []
      const capturedFrom = Date.now()
      const activity = { audibleSamples: 0, totalSamples: 0, maxRms: 0 }
      run.activity = activity
      const recorder = preferred ? new this.Recorder(stream, { mimeType: preferred }) : new this.Recorder(stream)
      run.recorder = recorder
      recorder.ondataavailable = event => { if (event.data.size && active()) parts.push(event.data) }
      recorder.onerror = fail
      recorder.onstop = () => {
        if (!active()) return
        if (parts.length) {
          const blob = new Blob(parts, { type: recorder.mimeType || 'audio/webm' })
          const capturedAt = Date.now()
          const serial = ++run.serial
          // Conservative near-silence gate; amplitude is not proof of speech.
          // Four 50ms samples above RMS 0.003 are required within each 6s file.
          const silent = activity.audibleSamples < 4
          this.onInput({ kind: silent ? 'silent' : 'audible', deviceLabel, capturedFrom, capturedAt })
          this.onDiagnostic({ code: silent ? 'segment-silent' : 'segment-queued', serial, ...activity })
          if (!silent) {
            if (blob.size <= 4 * 1024 * 1024) run.chunks.push({ id: serial, blob, capturedFrom, capturedAt })
            else this.onState('recording', '音声サイズが大きいため、この区間の送信を省略しました。')
          }
          this.prune(run)
        }
        try { recordSegment(); void this.flush(run) } catch { fail() }
      }
      recorder.start()
      run.segmentTimer = setTimeout(() => { if (active() && recorder.state === 'recording') recorder.stop() }, 6000)
    }
    run.deadlineTimer = setTimeout(() => { if (this.run === run) this.stop() }, expiresAt - Date.now())
    run.purgeTimer = setInterval(() => { if (!active()) { if (this.run === run) this.stop(); return } this.prune(run) }, 5000)
    try {
      const context = run.context = new this.AudioContextClass()
      const resumed = await new Promise((resolve, reject) => {
        run.cancelResume = () => resolve(false)
        run.resumeTimer = setTimeout(() => reject(new Error('マイクの入力確認を開始できません。再試行してください。')), 30000)
        Promise.resolve(context.resume()).then(() => resolve(true), reject)
      }).finally(() => { clearTimeout(run.retryTimer); clearTimeout(run.resumeTimer); run.cancelResume = null })
      if (!resumed || this.run !== run) return false
      const analyser = context.createAnalyser(); analyser.fftSize = 1024
      context.createMediaStreamSource(stream).connect(analyser)
      const samples = new Float32Array(analyser.fftSize)
      run.meterTimer = setInterval(() => {
        if (!active() || !run.activity) return
        analyser.getFloatTimeDomainData(samples)
        const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
        run.activity.totalSamples++
        if (rms >= 0.003) run.activity.audibleSamples++
        run.activity.maxRms = Math.max(run.activity.maxRms, rms)
        this.onLevel(Math.min(100, Math.round(rms * 600)))
      }, 50)
      recordSegment(); this.onState('recording'); return true
    } catch (err) { fail(); throw err }
  }
  prune(run) {
    run.chunks = run.chunks.filter(chunk => chunk.capturedAt >= Date.now() - 95000).slice(-7)
    while (run.chunks.reduce((n,c) => n + c.blob.size, 0) > 12 * 1024 * 1024) run.chunks.shift()
  }
  async flush(run) {
    if (this.run !== run || run.sending || Date.now() >= run.expiresAt) return
    this.prune(run)
    const chunks = run.chunks.slice()
    let succeeded = false
    if (!chunks.length) return
    run.sending = true
    try {
      const segments = []
      for (const chunk of chunks) segments.push({ base64: await this.encode(chunk.blob), mimeType: chunk.blob.type, capturedFrom: chunk.capturedFrom, capturedAt: chunk.capturedAt })
      if (this.run !== run || Date.now() >= run.expiresAt) return
      this.onDiagnostic({ code: 'upload-start', segments: segments.length })
      const result = await this.send(run.sessionId, segments)
      if (this.run !== run) return
      if (result.status === 409 || result.status === 401 || result.status === 403) { this.stop(); return }
      if (!result.ok || !result.updated) throw new Error(result.error || '音声の文字起こしを更新できませんでした。')
      const sent = new Set(chunks.map(chunk => chunk.id))
      run.chunks = run.chunks.filter(chunk => !sent.has(chunk.id))
      this.onDiagnostic({ code: 'upload-done', segments: segments.length })
      this.onSaved({ ...result, capturedFrom: chunks[0].capturedFrom, capturedAt: chunks.at(-1).capturedAt, deviceLabel: String(run.stream.getTracks()[0]?.label || '既定のマイク').slice(0,120) })
      this.onState('recording')
      succeeded = true
    } catch {
      if (this.run === run) this.onState('recording', '音声文脈の更新が遅れています。投稿・投影は継続します。')
    } finally {
      run.sending = false
      if (this.run === run && Date.now() < run.expiresAt && run.chunks.length) {
        clearTimeout(run.retryTimer)
        // Drain queued segments without waiting for the next recording to finish.
        run.retryTimer = setTimeout(() => { run.retryTimer = null; void this.flush(run) }, succeeded ? 0 : 2000)
      }
    }
  }
}
globalThis.SupporTalkAudioReference = SupporTalkAudioReference
