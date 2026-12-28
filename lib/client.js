window.__ModuleLoader__.load({
  id: '@dsh-external/dsh-work-environment',
  factory(require) {
    var module = { exports: {} }
    var exports = module.exports
    var React = require('react')
    var h = React.createElement

    /** Dictionary namespace owned by this plugin. */
    var NS = 'work-environment'

    /** Simplified Chinese dictionary (the key-set source of truth). */
    var zh = {
      checking:'诊断中…', check:'诊断已保存环境（写入临时文件）', auto:'自动', session:'本会话 Shell', confirmWsl:'WSL 命令以 Linux 用户身份执行，不受 Windows 沙箱限制。仅对可信项目启用。',
      'row.title': '工作环境',
      'row.desc': '自动模式下，WSL 工作区使用对应发行版，其余工作区使用默认环境。可在输入框下方单独切换当前会话。',
      'mode.local': '本地电脑',
      'mode.wsl': 'WSL',
      'field.distro': '发行版',
      'field.path': 'WSL 工作目录',
      'field.pathPlaceholder': '/home/<用户>/<项目>',
      'field.pathHint': '绝对 Linux 路径；保存后会自动在侧边栏创建对应工作区（\\\\wsl.localhost\\<发行版>\\...）。',
      'field.distroHint': '命令默认从该发行版启动；文件工具同时可读写它的文件。',
      'action.save': '保存',
      'action.saving': '保存中…',
      'action.retry': '重试',
      'action.refresh': '重新检测',
      'status.loading': '正在检测 WSL…',
      'status.savedLocal': '已切换到本地电脑。',
      'status.savedWsl': '已切换到 WSL（{distro}），命令将在 WSL 内运行。',
      'status.workspaceReady': '工作区已就绪：{path}',
      'status.workspaceOpen': '打开侧边栏中的工作区即可编辑其文件。',
      'status.wslReady': '已检测到 WSL {version}；发行版：{distros}。',
      'status.wslOld': '已检测到 WSL（版本未知）；发行版：{distros}。',
      'status.wslUnavailable': '未检测到可用的 WSL：{error}',
      'status.wslUnsupported': '当前宿主平台是 {platform}，WSL 仅在 Windows 上可用。',
      'status.currentLocal': '当前：本地电脑（命令经 pwsh 在本机运行）。',
      'status.currentWsl': '当前：WSL（{distro} · {path}，命令经 wsl_bash 在 WSL 内运行）。',
      'status.stateProblem': '工作环境状态文件有问题，本次已回退到本地电脑：{message}。重新保存即可覆盖它。',
      'note.wslCommandsUnconfined': '注意：WSL 内的命令不经过 DSH 的 Windows 文件沙箱，请只在信任的项目中启用。',
      'error.load': '读取工作环境状态失败：{message}',
      'error.network': '无法连接宿主进程。',
      'error.apply': '保存失败：{message}',
      'error.distroRequired': '请选择 WSL 发行版。',
      'error.pathRequired': '请填写绝对 Linux 工作目录（以 / 开头）。',
      'warning.prefix': '提示：{message}',
      'flow.title': '选择工作区目录',
      'flow.chooseLocal': '本地文件夹…',
      'flow.chooseLocalHint': '在 Windows 上选择一个目录作为工作区',
      'flow.chooseWsl': 'WSL 文件夹…',
      'flow.chooseWslHint': '浏览 WSL 发行版里的目录；在该工作区新建的会话会在 WSL 内执行命令',
      'flow.note': 'WSL 工作区里的文件由文件工具直接编辑，shell 命令在 WSL 内执行。',
      'flow.wslLoading': '正在检测 WSL…',
      'flow.wslLoadFailed': '检测 WSL 失败：{message}',
      'flow.close': '关闭',
      'browse.distro': '发行版',
      'browse.path': '目录',
      'browse.go': '前往',
      'browse.up': '上级目录',
      'browse.loading': '正在读取目录…',
      'browse.empty': '这里没有子目录',
      'browse.choose': '选择此文件夹',
      'browse.cancel': '取消',
      'browse.truncated': '仅显示前 500 个目录',
      'browse.error': '无法读取该目录：{message}',
    }

    /** English dictionary, key-identical to the Chinese source of truth. */
    var en = {
      checking:'Checking…', check:'Test saved environment (writes temporary file)', auto:'Auto', session:'Session shell', confirmWsl:'WSL runs as your Linux user outside the Windows sandbox. Enable only for trusted projects.',
      'row.title': 'Work environment',
      'row.desc': 'Auto uses the matching distribution for WSL folders and the default elsewhere. Override the session shell below the composer.',
      'mode.local': 'Local computer',
      'mode.wsl': 'WSL',
      'field.distro': 'Distribution',
      'field.path': 'WSL directory',
      'field.pathPlaceholder': '/home/<user>/<project>',
      'field.pathHint': 'Absolute Linux path; saving opens a matching workspace in the sidebar (\\\\wsl.localhost\\<distro>\\...).',
      'field.distroHint': 'Commands start in this distribution; the file tools can read and write its files too.',
      'action.save': 'Save',
      'action.saving': 'Saving…',
      'action.retry': 'Retry',
      'action.refresh': 'Check again',
      'status.loading': 'Detecting WSL…',
      'status.savedLocal': 'Switched to the local computer.',
      'status.savedWsl': 'Switched to WSL ({distro}); commands now run inside WSL.',
      'status.workspaceReady': 'Workspace ready: {path}',
      'status.workspaceOpen': 'Open the workspace in the sidebar to edit its files.',
      'status.wslReady': 'WSL {version} detected; distributions: {distros}.',
      'status.wslOld': 'WSL detected (version unknown); distributions: {distros}.',
      'status.wslUnavailable': 'No usable WSL detected: {error}',
      'status.wslUnsupported': 'This host platform is {platform}; WSL is available only on Windows.',
      'status.currentLocal': 'Current: local computer (commands run in pwsh on this machine).',
      'status.currentWsl': 'Current: WSL ({distro} · {path}; commands run in wsl_bash inside WSL).',
      'status.stateProblem': 'The work-environment state file has a problem, so this run fell back to the local computer: {message}. Save again to replace it.',
      'note.wslCommandsUnconfined': 'Note: commands inside WSL bypass the DSH Windows file sandbox; enable this only for trusted projects.',
      'error.load': 'Could not read the work-environment state: {message}',
      'error.network': 'Cannot reach the host process.',
      'error.apply': 'Could not save: {message}',
      'error.distroRequired': 'Choose a WSL distribution.',
      'error.pathRequired': 'Enter an absolute Linux working directory (starting with /).',
      'warning.prefix': 'Note: {message}',
      'flow.title': 'Choose a workspace folder',
      'flow.chooseLocal': 'Local folder…',
      'flow.chooseLocalHint': 'Pick a directory on this Windows computer',
      'flow.chooseWsl': 'WSL folder…',
      'flow.chooseWslHint': 'Browse a WSL distribution; sessions started in that workspace run their commands inside WSL',
      'flow.note': 'Files in a WSL workspace are edited directly by the file tools, and shell commands run inside WSL.',
      'flow.wslLoading': 'Detecting WSL…',
      'flow.wslLoadFailed': 'Could not detect WSL: {message}',
      'flow.close': 'Close',
      'browse.distro': 'Distribution',
      'browse.path': 'Directory',
      'browse.go': 'Go',
      'browse.up': 'Parent folder',
      'browse.loading': 'Loading…',
      'browse.empty': 'No subdirectories',
      'browse.choose': 'Use this folder',
      'browse.cancel': 'Cancel',
      'browse.truncated': 'Only the first 500 folders are shown',
      'browse.error': 'Cannot read this directory: {message}',
    }

    /** Injected stylesheet (theme tokens with CSS fallbacks). */
    var CSS = [
      '.dshw-group{display:flex;flex-direction:column;gap:10px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2);}',
      '.dshw-title{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:400;line-height:22px;}',
      '.dshw-desc{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;}',
      '.dshw-modes{display:flex;flex-wrap:wrap;align-items:stretch;gap:8px;}',
      '.dshw-cube{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l4,var(--dsw-alias-border-l2));border-radius:var(--dsw-radius-xl,12px);font:inherit;color:var(--dsw-alias-label-primary);cursor:pointer;background:0 0;flex:1 1 160px;justify-content:center;align-items:center;gap:4px;padding:14px 20px;font-size:13px;line-height:20px;display:flex;}',
      '.dshw-cube:hover:not(.dshw-selected):not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));}',
      '.dshw-cube.dshw-selected{background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-2));border-color:var(--dsw-static-neutral-bluish-400,var(--dsw-alias-brand-primary));}',
      '.dshw-cube:disabled{opacity:.5;cursor:not-allowed;}',
      '.dshw-fields{display:flex;flex-wrap:wrap;gap:10px;}',
      '.dshw-field{display:flex;flex-direction:column;gap:4px;flex:1 1 220px;min-width:0;}',
      '.dshw-label{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;}',
      '.dshw-input,.dshw-select{box-sizing:border-box;width:100%;font:inherit;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-m,8px);padding:6px 8px;}',
      '.dshw-input:focus,.dshw-select:focus{outline:none;border-color:var(--dsw-alias-brand-primary);}',
      '.dshw-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}',
      '.dshw-button{box-sizing:border-box;font:inherit;font-size:13px;line-height:20px;border-radius:var(--dsw-radius-m,8px);padding:5px 14px;cursor:pointer;}',
      '.dshw-button.dshw-primary{color:#fff;background:var(--dsw-alias-brand-primary);border:.5px solid var(--dsw-alias-brand-primary);}',
      '.dshw-button.dshw-primary:disabled{opacity:.55;cursor:default;}',
      '.dshw-button.dshw-ghost{color:var(--dsw-alias-label-secondary);background:0 0;border:.5px solid transparent;}',
      '.dshw-button.dshw-ghost:hover:not(:disabled){color:var(--dsw-alias-label-primary);}',
      '.dshw-note{font-size:12px;line-height:18px;}',
      '.dshw-note.dshw-ok{color:var(--dsw-alias-state-success-primary);}',
      '.dshw-note.dshw-warn{color:var(--dsw-alias-state-warn-primary);}',
      '.dshw-note.dshw-error{color:var(--dsw-alias-state-error-primary);}',
      '.dshw-muted{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;}',
      '.dshw-flow-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:1000;}',
      '.dshw-flow-panel{box-sizing:border-box;width:min(560px,calc(100vw - 48px));max-height:min(640px,calc(100vh - 80px));display:flex;flex-direction:column;gap:12px;background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-1));border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-xl,12px);padding:16px;color:var(--dsw-alias-label-primary);box-shadow:0 18px 48px rgba(0,0,0,.28);}',
      '.dshw-flow-panel:focus{outline:none;}',
      '.dshw-flow-head{display:flex;align-items:center;justify-content:space-between;gap:12px;}',
      '.dshw-flow-title{font-size:14px;line-height:22px;}',
      '.dshw-flow-close{background:0 0;border:0;color:var(--dsw-alias-label-secondary);font-size:18px;line-height:18px;cursor:pointer;padding:2px 6px;border-radius:var(--dsw-radius-m,8px);}',
      '.dshw-flow-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));}',
      '.dshw-flow-options{display:flex;flex-direction:column;gap:8px;}',
      '.dshw-flow-option{display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left;font:inherit;cursor:pointer;padding:12px 14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-l,10px);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}',
      '.dshw-flow-option:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);}',
      '.dshw-flow-option:disabled{opacity:.55;cursor:default;}',
      '.dshw-flow-option-label{font-size:13px;line-height:20px;}',
      '.dshw-flow-option-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
      '.dshw-flow-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
      '.dshw-flow-fields{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;}',
      '.dshw-flow-field{display:flex;flex-direction:column;gap:4px;min-width:0;}',
      '.dshw-flow-field.dshw-grow{flex:1 1 220px;}',
      '.dshw-flow-list{display:flex;flex-direction:column;overflow:auto;max-height:280px;min-height:96px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-m,8px);padding:4px;}',
      '.dshw-flow-entry{font:inherit;text-align:left;font-size:13px;line-height:20px;background:0 0;border:0;color:var(--dsw-alias-label-primary);cursor:pointer;padding:5px 8px;border-radius:var(--dsw-radius-s,6px);}',
      '.dshw-flow-entry:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));}',
      '.dshw-flow-footer{display:flex;justify-content:flex-end;gap:8px;}',
      '.dshw-flow-empty{padding:12px 8px;color:var(--dsw-alias-label-secondary);font-size:12px;}',
    ].join('')

    /** Install the stylesheet once; returns its removal. */
    function installStyles() {
      var tagId = '@dsh-external/dsh-work-environment/settings.css'
      if (typeof document === 'undefined') return function () {}
      var existing = document.querySelector('style[data-plugin-css="' + tagId + '"]')
      if (existing !== null) return function () {}
      var tag = document.createElement('style')
      tag.dataset.plugin = '@dsh-external/dsh-work-environment'
      tag.dataset.pluginCss = tagId
      tag.textContent = CSS
      document.head.appendChild(tag)
      return function () {
        tag.remove()
      }
    }

    /** Fetch one JSON route; never throws. */
    async function request(path, init) {
      var response
      try {
        response = await fetch(path, init)
      } catch (error) {
        return { ok: false, code: 'network', message: String((error && error.message) || error) }
      }
      var payload = null
      try {
        payload = await response.json()
      } catch (error) {
        payload = null
      }
      if (payload !== null && typeof payload === 'object') {
        if (response.ok && (payload.ok === true || Array.isArray(payload.checks))) return payload
        return {
          ok: false,
          code: typeof payload.code === 'string' ? payload.code : 'http',
          message: typeof payload.message === 'string' ? payload.message : 'HTTP ' + String(response.status),
        }
      }
      return { ok: false, code: 'http', message: 'HTTP ' + String(response.status) }
    }

    /** Interpolate `{name}` placeholders in one dictionary string. */
    function format(text, params) {
      if (params === undefined || params === null) return text
      return String(text).replace(/\{([a-z0-9_]+)\}/gi, function (match, key) {
        var value = params[key]
        return value === undefined || value === null ? match : String(value)
      })
    }

    /** A note line below the controls. */
    function Note(props) {
      return h('div', { className: 'dshw-note dshw-' + props.kind }, props.text)
    }

    /** One mode cube. */
    function ModeCube(props) {
      return h('button', {
        type: 'button',
        className: 'dshw-cube' + (props.selected ? ' dshw-selected' : ''),
        'aria-pressed': props.selected === true,
        disabled: props.disabled === true,
        title: props.title,
        onClick: props.onSelect,
      }, props.label)
    }

    /**
     * The General-settings row: current environment, mode switch, WSL target
     * fields, and the save action. Every visible string comes from the plugin's
     * own dictionary; state and writes go through the Host routes.
     */
    function WorkEnvironmentRow(props) {
      var t = props.t
      var phaseState = React.useState('loading')
      var phase = phaseState[0]
      var setPhase = phaseState[1]
      var dataState = React.useState(null)
      var data = dataState[0]
      var setData = dataState[1]
      var errorState = React.useState(null)
      var error = errorState[0]
      var setError = errorState[1]
      var modeState = React.useState('local')
      var mode = modeState[0]
      var setMode = modeState[1]
      var distroState = React.useState('')
      var distro = distroState[0]
      var setDistro = distroState[1]
      var pathState = React.useState('')
      var linuxPath = pathState[0]
      var setLinuxPath = pathState[1]
      var busyState = React.useState(false)
      var busy = busyState[0]
      var setBusy = busyState[1]
      var noticeState = React.useState(null)
      var notice = noticeState[0]
      var setNotice = noticeState[1]

      function adopt(payload) {
        setData(payload)
        setPhase('ready')
        var state = payload.state || {}
        var nextMode = state.mode === 'wsl' ? 'wsl' : 'local'
        setMode(nextMode)
        var distros = (payload.diagnostics && payload.diagnostics.wsl && payload.diagnostics.wsl.distros) || []
        setDistro(state.distro || distros[0] || '')
        setLinuxPath(state.linuxPath || '')
      }

      function load() {
        setPhase('loading')
        setError(null)
        request('work-environment/state', { headers: { accept: 'application/json' } }).then(function (payload) {
          if (payload.ok === false) {
            setPhase('error')
            setError(payload.code === 'network' ? t('error.network') : t('error.load', { message: payload.message }))
            return
          }
          adopt(payload)
        }, function (failure) {
          setPhase('error')
          setError(t('error.load', { message: String((failure && failure.message) || failure) }))
        })
      }

      React.useEffect(function () {
        var cancelled = false
        setPhase('loading')
        request('work-environment/state', { headers: { accept: 'application/json' } }).then(function (payload) {
          if (cancelled) return
          if (payload.ok === false) {
            setPhase('error')
            setError(payload.code === 'network' ? t('error.network') : t('error.load', { message: payload.message }))
            return
          }
          adopt(payload)
        }, function (failure) {
          if (cancelled) return
          setPhase('error')
          setError(t('error.load', { message: String((failure && failure.message) || failure) }))
        })
        return function () {
          cancelled = true
        }
      }, [])

      function refresh() {
        setNotice(null)
        request('work-environment/refresh', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }).then(function (payload) {
          if (payload.ok === false) {
            setNotice({ kind: 'error', text: t('error.apply', { message: payload.message }) })
            return
          }
          var refreshed = payload.diagnostics || {}
          var wslInfo = refreshed.wsl || {}
          var list = Array.isArray(wslInfo.distros) ? wslInfo.distros : []
          var saved = payload.state || {}
          setData(function (current) {
            return Object.assign({}, current, { diagnostics: payload.diagnostics, state: payload.state, workspace: payload.workspace })
          })
          setDistro(function (previous) {
            if (previous.length > 0 && list.indexOf(previous) >= 0) return previous
            if (typeof saved.distro === 'string' && list.indexOf(saved.distro) >= 0) return saved.distro
            return list[0] || previous
          })
          setLinuxPath(function (previous) {
            if (previous.length > 0) return previous
            return saved.mode === 'wsl' && typeof saved.linuxPath === 'string' ? saved.linuxPath : ''
          })
        })
      }

      function save() {
        if (busy) return
        if (mode === 'wsl') {
          if (distro.trim().length === 0) {
            setNotice({ kind: 'error', text: t('error.distroRequired') })
            return
          }
          if (linuxPath.trim().length === 0 || linuxPath.trim().charAt(0) !== '/') {
            setNotice({ kind: 'error', text: t('error.pathRequired') })
            return
          }
        }
        setBusy(true)
        setNotice(null)
        var body = mode === 'wsl'
          ? { mode: 'wsl', distro: distro.trim(), linuxPath: linuxPath.trim() }
          : { mode: 'local' }
        request('work-environment/apply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }).then(function (payload) {
          setBusy(false)
          if (payload.ok === false) {
            setNotice({ kind: 'error', text: payload.code === 'network' ? t('error.network') : t('error.apply', { message: payload.message }) })
            return
          }
          adopt(payload)
          var warnings = Array.isArray(payload.warnings) ? payload.warnings : []
          var text = mode === 'wsl'
            ? t('status.savedWsl', { distro: distro.trim() })
            : t('status.savedLocal')
          // The ready workspace has its own persistent note below the controls;
          // the save notice only confirms the switch.
          setNotice({
            kind: warnings.length > 0 ? 'warn' : 'ok',
            text: text + (warnings.length > 0 ? ' ' + t('warning.prefix', { message: warnings.join('; ') }) : ''),
          })
        }, function (failure) {
          setBusy(false)
          setNotice({ kind: 'error', text: t('error.apply', { message: String((failure && failure.message) || failure) }) })
        })
      }

      var children = [h('div', { key: 'title', className: 'dshw-title' }, t('row.title'))]

      if (phase === 'loading') {
        children.push(h('div', { key: 'loading', className: 'dshw-muted' }, t('status.loading')))
        return h('div', { className: 'dshw-group' }, children)
      }
      if (phase === 'error') {
        children.push(h('div', { key: 'error', className: 'dshw-note dshw-error' }, String(error || t('status.loading'))))
        children.push(h('div', { key: 'actions', className: 'dshw-actions' },
          h('button', { type: 'button', className: 'dshw-button dshw-primary', onClick: load }, t('action.retry'))))
        return h('div', { className: 'dshw-group' }, children)
      }

      var diagnostics = (data && data.diagnostics) || {}
      var wsl = diagnostics.wsl || { available: false, distros: [], version: null, error: null }
      var distros = Array.isArray(wsl.distros) ? wsl.distros : []
      var workspace = (data && data.workspace) || null
      var current = (data && data.state) || { mode: 'local' }
      var platform = (data && data.platform) || diagnostics.platform || 'unknown'
      var supportsWsl = platform === 'win32'

      children.push(h('div', { key: 'desc', className: 'dshw-desc' }, t('row.desc')))
      children.push(h('div', { key: 'status', className: 'dshw-muted' },
        current.mode === 'wsl'
          ? t('status.currentWsl', { distro: current.distro || distro, path: current.linuxPath || linuxPath })
          : t('status.currentLocal')))
      if (data && typeof data.stateProblem === 'string' && data.stateProblem.length > 0) {
        children.push(h(Note, { key: 'stateProblem', kind: 'warn', text: t('status.stateProblem', { message: data.stateProblem }) }))
      }

      var modeRow = h('div', { key: 'modes', className: 'dshw-modes' }, [
        h(ModeCube, {
          key: 'local',
          label: t('mode.local'),
          selected: mode === 'local',
          onSelect: function () { setMode('local') },
          title: t('status.currentLocal'),
        }),
        h(ModeCube, {
          key: 'wsl',
          label: t('mode.wsl'),
          selected: mode === 'wsl',
          disabled: !supportsWsl || !wsl.available,
          title: !supportsWsl
            ? t('status.wslUnsupported', { platform: platform })
            : !wsl.available ? t('status.wslUnavailable', { error: wsl.error || 'not found' }) : t('field.distroHint'),
          onSelect: function () {
            if (!supportsWsl || !wsl.available) return
            setMode('wsl')
            if (distro.length === 0 && distros.length > 0) setDistro(distros[0])
          },
        }),
      ])
      children.push(modeRow)

      if (!supportsWsl) {
        children.push(h(Note, { key: 'unsupported', kind: 'warn', text: t('status.wslUnsupported', { platform: platform }) }))
      } else if (!wsl.available) {
        children.push(h(Note, {
          key: 'unavailable',
          kind: 'warn',
          text: t('status.wslUnavailable', { error: wsl.error || 'not found' }),
        }))
      } else {
        children.push(h(Note, {
          key: 'ready',
          kind: 'muted',
          text: wsl.version
            ? t('status.wslReady', { version: wsl.version, distros: distros.join(', ') })
            : t('status.wslOld', { distros: distros.join(', ') }),
        }))
      }
      if (supportsWsl && wsl.available) {
        children.push(h(Note, { key: 'unconfined', kind: 'muted', text: t('note.wslCommandsUnconfined') }))
      }

      if (mode === 'wsl' && supportsWsl && wsl.available) {
        var distroField = distros.length > 0
          ? h('select', {
            className: 'dshw-select',
            value: distro,
            onChange: function (event) { setDistro(event.target.value) },
            'aria-label': t('field.distro'),
          }, distros.map(function (name) {
            return h('option', { key: name, value: name }, name)
          }))
          : h('input', {
            className: 'dshw-input',
            value: distro,
            onChange: function (event) { setDistro(event.target.value) },
            placeholder: 'Ubuntu',
            'aria-label': t('field.distro'),
          })
        children.push(h('div', { key: 'fields', className: 'dshw-fields' }, [
          h('label', { key: 'distro', className: 'dshw-field' }, [
            h('span', { key: 'label', className: 'dshw-label' }, t('field.distro')),
            distroField,
            h('span', { key: 'hint', className: 'dshw-muted' }, t('field.distroHint')),
          ]),
          h('label', { key: 'path', className: 'dshw-field' }, [
            h('span', { key: 'label', className: 'dshw-label' }, t('field.path')),
            h('input', {
              className: 'dshw-input',
              value: linuxPath,
              onChange: function (event) { setLinuxPath(event.target.value) },
              placeholder: t('field.pathPlaceholder'),
              spellCheck: false,
              'aria-label': t('field.path'),
            }),
            h('span', { key: 'hint', className: 'dshw-muted' }, t('field.pathHint')),
          ]),
        ]))
      }

      var actions = [
        h('button', {key:'check', type:'button', className:'dshw-button dshw-ghost', disabled:busy,
          onClick:async function(){
            setBusy('checking')
            setNotice(null)
            var report = await post('check', {})
            setBusy(false)
            setNotice({kind:report.ok?'ok':'error',text:report.checks ? report.checks.map(function(c){
              return (c.ok?'✓ ':'✗ ')+c.name+(c.ok?'':' '+c.detail)
            }).join(' · ') : report.message})
          }}, t(busy==='checking'?'checking':'check')),
        h('button', {
          key: 'save',
          type: 'button',
          className: 'dshw-button dshw-primary',
          disabled: busy || (mode === 'wsl' && (!supportsWsl || !wsl.available)),
          onClick: save,
        }, busy===true ? t('action.saving') : t('action.save')),
        h('button', {
          key: 'refresh',
          type: 'button',
          className: 'dshw-button dshw-ghost',
          disabled: busy,
          onClick: refresh,
        }, t('action.refresh')),
      ]
      children.push(h('div', { key: 'actions', className: 'dshw-actions' }, actions))
      if (notice !== null) children.push(h(Note, { key: 'notice', kind: notice.kind, text: notice.text }))
      if (current.mode === 'wsl' && workspace && workspace.available === true && workspace.path) {
        children.push(h(Note, { key: 'workspace', kind: 'ok', text: t('status.workspaceReady', { path: workspace.path }) + ' ' + t('status.workspaceOpen') }))
      }
      return h('div', { className: 'dshw-group' }, children)
    }

    /** Join one directory name under a POSIX base. */
    function joinLinuxPath(base, name) {
      return base === '/' || base === '' ? '/' + name : base.replace(/\/+$/u, '') + '/' + name
    }

    /** The Windows UNC spelling of one WSL directory. */
    function wslUncPath(distro, linuxPath) {
      var suffix = linuxPath === '/' ? '' : String(linuxPath).replace(/\//gu, '\\')
      return '\\\\wsl.localhost\\' + distro + suffix
    }

    /**
     * Directory-flow occupant shared by the blank-session Hero workspace picker
     * and the sidebar Add workspace action. It first asks where to pick from:
     * the local computer (the native OS chooser, unchanged) or a WSL
     * distribution (a Host-backed directory browser). The chosen path flows back
     * to the shipped picker, which creates the Workspace; when that path is a
     * WSL folder, sessions started there run their commands inside WSL.
     */
    function WslDirectoryFlow(props) {
      var t = props.t
      var open = props.open === true
      var busy = props.busy === true
      var pickLocal = props.pickLocal
      var loadEnvironment = props.loadEnvironment
      var listWsl = props.listWsl
      var onPicked = props.onPicked
      var onCancel = props.onCancel
      var onError = props.onError

      var phaseState = React.useState('closed')
      var phase = phaseState[0]
      var setPhase = phaseState[1]
      var distrosState = React.useState([])
      var distros = distrosState[0]
      var setDistros = distrosState[1]
      var distroState = React.useState('')
      var distro = distroState[0]
      var setDistro = distroState[1]
      var pathState = React.useState('')
      var linuxPath = pathState[0]
      var setLinuxPath = pathState[1]
      var parentState = React.useState(null)
      var parent = parentState[0]
      var setParent = parentState[1]
      var entriesState = React.useState([])
      var entries = entriesState[0]
      var setEntries = entriesState[1]
      var truncatedState = React.useState(false)
      var truncated = truncatedState[0]
      var setTruncated = truncatedState[1]
      var listBusyState = React.useState(false)
      var listBusy = listBusyState[0]
      var setListBusy = listBusyState[1]
      var localBusyState = React.useState(false)
      var localBusy = localBusyState[0]
      var setLocalBusy = localBusyState[1]
      var errorState = React.useState(null)
      var error = errorState[0]
      var setError = errorState[1]
      var envPhaseState = React.useState('loading')
      var envPhase = envPhaseState[0]
      var setEnvPhase = envPhaseState[1]
      var envErrorState = React.useState(null)
      var envError = envErrorState[0]
      var setEnvError = envErrorState[1]
      var requestSequence = React.useRef(0)
      var panelRef = React.useRef(null)
      var openRef = React.useRef(open)
      openRef.current = open
      var onCancelRef = React.useRef(onCancel)
      onCancelRef.current = onCancel

      function reloadEnvironment() {
        setEnvPhase('loading')
        setEnvError(null)
        loadEnvironment().then(function (payload) {
          if (!openRef.current) return
          if (!payload || payload.ok === false) {
            setEnvPhase('error')
            setEnvError(payload && payload.code === 'network'
              ? t('error.network')
              : String((payload && payload.message) || t('error.network')))
            return
          }
          var diagnostics = (payload && payload.diagnostics) || {}
          var wsl = diagnostics.wsl || {}
          var list = Array.isArray(wsl.distros) ? wsl.distros : []
          var saved = (payload && payload.state) || {}
          setDistros(list)
          setDistro(saved.distro || list[0] || '')
          setEnvPhase('ready')
        }, function (reason) {
          if (!openRef.current) return
          setEnvPhase('error')
          setEnvError(String((reason && reason.message) || reason))
        })
      }

      React.useEffect(function () {
        if (!open) {
          setPhase('closed')
          setError(null)
          setEntries([])
          setListBusy(false)
          requestSequence.current += 1
          return undefined
        }
        setPhase('choose')
        setError(null)
        setEntries([])
        setListBusy(false)
        setTruncated(false)
        setParent(null)
        setLinuxPath('')
        requestSequence.current += 1
        reloadEnvironment()
        return function () {
          requestSequence.current += 1
        }
      }, [open])

      React.useEffect(function () {
        if (!open) return undefined
        var previous = typeof document !== 'undefined' ? document.activeElement : null
        function onKeyDown(event) {
          if (event.key === 'Escape') {
            onCancelRef.current()
            return
          }
          if (event.key !== 'Tab') return
          var panel = panelRef.current
          if (!panel) return
          var focusable = panel.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')
          var nodes = []
          for (var index = 0; index < focusable.length; index++) nodes.push(focusable[index])
          if (nodes.length === 0) {
            event.preventDefault()
            panel.focus()
            return
          }
          var first = nodes[0]
          var last = nodes[nodes.length - 1]
          var active = typeof document !== 'undefined' ? document.activeElement : null
          var inside = active !== null && active !== undefined && panel.contains(active)
          if (event.shiftKey) {
            if (!inside || active === first || active === panel) {
              event.preventDefault()
              last.focus()
            }
          } else if (!inside || active === last) {
            event.preventDefault()
            first.focus()
          }
        }
        if (typeof window !== 'undefined') window.addEventListener('keydown', onKeyDown)
        return function () {
          if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeyDown)
          if (previous && typeof previous.focus === 'function' && typeof document !== 'undefined' && previous !== document.body) {
            try {
              previous.focus()
            } catch (error) {
              // The opener may have been removed while the dialog was open.
            }
          }
        }
      }, [open])

      React.useEffect(function () {
        if (!open || phase === 'closed') return
        var panel = panelRef.current
        if (panel && typeof panel.focus === 'function') panel.focus()
      }, [open, phase])

      function loadDirectory(nextPath) {
        var token = ++requestSequence.current
        setListBusy(true)
        setError(null)
        listWsl(distro, nextPath).then(function (payload) {
          if (token !== requestSequence.current) return
          setListBusy(false)
          if (!payload || payload.ok === false) {
            setError(payload && payload.code === 'network'
              ? t('error.network')
              : t('browse.error', { message: (payload && payload.message) || 'not found' }))
            return
          }
          setDistro(payload.distro)
          setLinuxPath(payload.path)
          setParent(payload.parent === undefined ? null : payload.parent)
          setEntries(Array.isArray(payload.entries) ? payload.entries : [])
          setTruncated(payload.truncated === true)
        }, function (reason) {
          if (token !== requestSequence.current) return
          setListBusy(false)
          setError(t('browse.error', { message: String((reason && reason.message) || reason) }))
        })
      }

      function chooseLocal() {
        if (localBusy || busy) return
        setLocalBusy(true)
        Promise.resolve().then(pickLocal).then(function (path) {
          setLocalBusy(false)
          if (path === null || path === undefined) {
            onCancel()
            return
          }
          onPicked(String(path))
        }, function (reason) {
          setLocalBusy(false)
          onError(String((reason && reason.message) || reason))
        })
      }

      function openBrowse() {
        setPhase('browse')
        setEntries([])
        setError(null)
        loadDirectory(undefined)
      }

      function onDistroChange(event) {
        var next = event.target.value
        setDistro(next)
        setEntries([])
        setParent(null)
        setLinuxPath('')
        setTruncated(false)
        setError(null)
        var token = ++requestSequence.current
        setListBusy(true)
        listWsl(next, undefined).then(function (payload) {
          if (token !== requestSequence.current) return
          setListBusy(false)
          if (!payload || payload.ok === false) {
            setError(t('browse.error', { message: (payload && payload.message) || 'not found' }))
            return
          }
          setLinuxPath(payload.path)
          setParent(payload.parent === undefined ? null : payload.parent)
          setEntries(Array.isArray(payload.entries) ? payload.entries : [])
          setTruncated(payload.truncated === true)
        }, function (reason) {
          if (token !== requestSequence.current) return
          setListBusy(false)
          setError(t('browse.error', { message: String((reason && reason.message) || reason) }))
        })
      }

      async function chooseWslFolder() {
        if (busy || listBusy) return
        var path = String(linuxPath || '').trim()
        if (path.length === 0 || path.charAt(0) !== '/') {
          setError(t('error.pathRequired'))
          return
        }
        var token = ++requestSequence.current
        setListBusy(true)
        try {
          var result = await listWsl(distro, path)
          if (token !== requestSequence.current) return
          if (!result.ok) return setError(result.message)
          var unc = wslUncPath(result.distro, result.path)
          try {
            var recent = recentPaths(result.distro).filter(function(p){return p !== result.path})
            localStorage.setItem('dshw.recent.'+result.distro,JSON.stringify([result.path].concat(recent).slice(0,8)))
          } catch {}
          onPicked(unc)
        } catch(e) { if (token === requestSequence.current) setError(String(e)) }
        finally { if (token === requestSequence.current) setListBusy(false) }
      }

      if (!open || phase === 'closed') return null

      var head = h('div', { className: 'dshw-flow-head' }, [
        h('div', { key: 'title', className: 'dshw-flow-title' }, t('flow.title')),
        h('button', {
          key: 'close',
          type: 'button',
          className: 'dshw-flow-close',
          'aria-label': t('flow.close'),
          onClick: onCancel,
        }, '×'),
      ])

      var content
      if (phase === 'choose') {
        var wslHint
        var wslDisabled = busy || envPhase !== 'ready' || distros.length === 0
        if (envPhase === 'loading') wslHint = t('flow.wslLoading')
        else if (envPhase === 'error') wslHint = t('flow.wslLoadFailed', { message: envError || t('error.network') })
        else wslHint = distros.length === 0 ? t('status.wslUnavailable', { error: 'not detected' }) : t('flow.chooseWslHint')
        content = [
          h('div', { key: 'options', className: 'dshw-flow-options' }, [
            h('button', {
              key: 'local',
              type: 'button',
              className: 'dshw-flow-option',
              disabled: localBusy || busy,
              onClick: chooseLocal,
            }, [
              h('span', { key: 'label', className: 'dshw-flow-option-label' }, t('flow.chooseLocal')),
              h('span', { key: 'hint', className: 'dshw-flow-option-hint' }, t('flow.chooseLocalHint')),
            ]),
            h('button', {
              key: 'wsl',
              type: 'button',
              className: 'dshw-flow-option',
              disabled: wslDisabled,
              onClick: openBrowse,
            }, [
              h('span', { key: 'label', className: 'dshw-flow-option-label' }, t('flow.chooseWsl')),
              h('span', { key: 'hint', className: 'dshw-flow-option-hint' }, wslHint),
            ]),
          ]),
          h('div', { key: 'note', className: 'dshw-flow-note' }, t('flow.note')),
        ]
        if (envPhase === 'error') {
          content.push(h('div', { key: 'envError', className: 'dshw-note dshw-error', role: 'alert' },
            t('flow.wslLoadFailed', { message: envError || t('error.network') })))
          content.push(h('div', { key: 'envRetry', className: 'dshw-actions' },
            h('button', {
              type: 'button',
              className: 'dshw-button dshw-ghost',
              onClick: function () { reloadEnvironment() },
            }, t('action.retry'))))
        }
      } else {
        var distroField = distros.length > 0
          ? h('select', {
            className: 'dshw-select',
            value: distro,
            disabled: listBusy || busy,
            onChange: onDistroChange,
            'aria-label': t('browse.distro'),
          }, distros.map(function (name) { return h('option', { key: name, value: name }, name) }))
          : h('input', {
            className: 'dshw-input',
            value: distro,
            disabled: listBusy || busy,
            onChange: function (event) { setDistro(event.target.value) },
            'aria-label': t('browse.distro'),
          })
        var rows = entries.map(function (name) {
          return h('button', {
            key: name,
            type: 'button',
            className: 'dshw-flow-entry',
            disabled: listBusy || busy,
            onClick: function () { loadDirectory(joinLinuxPath(linuxPath, name)) },
          }, '📁 ' + name)
        })
        if (rows.length === 0 && !listBusy) rows = [h('div', { key: 'empty', className: 'dshw-flow-empty' }, error === null ? t('browse.empty') : '')]
        content = [
          h('div', { key: 'fields', className: 'dshw-flow-fields' }, [
            h('label', { key: 'distro', className: 'dshw-flow-field' }, [
              h('span', { key: 'clabel', className: 'dshw-label' }, t('browse.distro')),
              distroField,
            ]),
            h('label', { key: 'path', className: 'dshw-flow-field dshw-grow' }, [
              h('span', { key: 'plabel', className: 'dshw-label' }, t('browse.path')),
              h('datalist',{key:'recent',id:'dshw-recent'},recentPaths(distro).map(function(p){return h('option',{key:p,value:p})})),
              h('input', {
                className: 'dshw-input',
                value: linuxPath, list:'dshw-recent',
                disabled: listBusy || busy,
                spellCheck: false,
                onChange: function (event) { setLinuxPath(event.target.value) },
                onKeyDown: function (event) {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    loadDirectory(linuxPath)
                  }
                },
                'aria-label': t('browse.path'),
              }),
            ]),
            h('div', { key: 'buttons', className: 'dshw-flow-field' }, [
              h('button', {
                key: 'up',
                type: 'button',
                className: 'dshw-button dshw-ghost',
                disabled: listBusy || busy || parent === null,
                onClick: function () { if (parent !== null) loadDirectory(parent) },
              }, t('browse.up')),
              h('button', {
                key: 'go',
                type: 'button',
                className: 'dshw-button dshw-ghost',
                disabled: listBusy || busy,
                onClick: function () { loadDirectory(linuxPath) },
              }, t('browse.go')),
            ]),
          ]),
          h('div', { key: 'list', className: 'dshw-flow-list' }, listBusy
            ? [h('div', { key: 'loading', className: 'dshw-flow-empty' }, t('browse.loading'))]
            : rows),
        ]
        if (truncated) content.push(h('div', { key: 'truncated', className: 'dshw-flow-note' }, t('browse.truncated')))
        if (error !== null) content.push(h('div', { key: 'error', className: 'dshw-note dshw-error' }, error))
        content.push(h('div', { key: 'footer', className: 'dshw-flow-footer' }, [
          h('button', {
            key: 'cancel',
            type: 'button',
            className: 'dshw-button dshw-ghost',
            onClick: onCancel,
          }, t('browse.cancel')),
          h('button', {
            key: 'choose',
            type: 'button',
            className: 'dshw-button dshw-primary',
            disabled: busy || listBusy,
            onClick: chooseWslFolder,
          }, t('browse.choose')),
        ]))
      }

      return h('div', {
        className: 'dshw-flow-backdrop',
        onClick: function (event) {
          if (event.target === event.currentTarget) onCancel()
        },
      }, [h('div', {
        key: 'panel',
        ref: panelRef,
        tabIndex: -1,
        className: 'dshw-flow-panel',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': t('flow.title'),
      }, [head].concat(content))])
    }

    /** Required Client services: the slot registry and the dictionary owner. */
    var inject = ['slots', 'locale']

    /**
     * Client plugin body: register the dictionaries, install styles, add the
     * Work environment row to Settings → General, and occupy the two workspace
     * directory-flow holes with the local/WSL chooser at a lower slot priority
     * so it shadows the shipped native occupant while this plugin is installed.
     */
    function recentPaths(distro) {
      try {
        var list = JSON.parse(localStorage.getItem('dshw.recent.'+distro))
        return Array.isArray(list)?list.filter(function(p){return typeof p==='string'}):[]
      } catch {return []}
    }

    function post(route, body) {
      return request('work-environment/'+route, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
    }

    function SessionShell(props) {
      var id=props.workSessionId, t=props.t
      var state=React.useState(null), data=state[0], update=state[1]
      var sequence=React.useRef(0)
      var retry=React.useRef(null)
      async function load(mode,distro,attempt) {
        clearTimeout(retry.current)
        attempt=attempt || 0
        var token=++sequence.current
        var result=await post('session',{id:id,mode:mode,distro:distro})
        if(token!==sequence.current)return
        if(result.ok)update(Object.assign({id:id},result))
        else if (!mode && attempt < 4 && (result.code==='inactive' || result.code==='network')) {
          retry.current=setTimeout(function(){load(undefined,undefined,attempt+1)},350*Math.pow(2,attempt))
        } else update({id:id,error:result.message || result.code || 'Unavailable'})
      }
      React.useEffect(function(){
        if(!id)return
        update(null)
        load()
        return function(){sequence.current++;clearTimeout(retry.current)}
      },[id])
      if(!id)return null
      if(!data||data.id!==id)return h('span',null,'Shell …')
      if(data.error)return h('button',{type:'button',title:data.error,onClick:function(){load()}},'Shell · '+t('action.retry'))
      var env=data.environment
      var active=env.mode==='local'?'Windows':env.distro
      return h('select',{'aria-label':t('session'),title:t('session'),style:{maxWidth:'154px',border:'1px solid #8885',borderRadius:'6px',padding:'1px 5px',background:'Canvas',color:'CanvasText',fontSize:'12px'},
        value:env.source==='override'?(env.mode==='local'?'local':'wsl:'+active):'auto',
        onFocus:function(){load()},
        onChange:function(event){
          var v=event.target.value
          if(v.startsWith('wsl:')){
            if(window.confirm(t('confirmWsl')))load('wsl',v.slice(4))
          }else load(v)
        }},
        h('option',{value:'auto'},t('auto')+(env.source==='override'?'':' · '+active)),
        h('option',{value:'local'},'Windows'),
        data.distros.map(function(d){return h('option',{key:d,value:'wsl:'+d},'WSL · '+d)}))
    }

    function apply(ctx) {
      ctx.slots.inject('conversation.composer.dock',function(){
        return ctx.slots.register({name:'conversation.composer.dock',id:'work-environment',order:5,locale:NS,
          inject:function(id){return {workSessionId:id}}},SessionShell)
      })
      ctx.effect(function () {
        return ctx.locale.register(NS, { zh: zh, en: en })
      }, 'work-environment: dictionaries')
      ctx.effect(installStyles, 'work-environment: styles')
      ctx.slots.inject('settings.general.item', function () {
        return ctx.slots.register({
          name: 'settings.general.item',
          id: 'work-environment',
          order: 14,
          locale: NS,
        }, WorkEnvironmentRow)
      })

      var uiWorkspace = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : undefined
      /** Open the shipped local chooser: the Desktop preload bridge first, then the Host picker. */
      function pickLocal() {
        var bridge = typeof globalThis !== 'undefined' ? globalThis.__DSH_DIRECTORY_PICKER__ : undefined
        if (bridge !== undefined && typeof bridge.pick === 'function') return Promise.resolve(bridge.pick())
        if (uiWorkspace !== undefined && typeof uiWorkspace.pickDirectory === 'function') return uiWorkspace.pickDirectory()
        return Promise.reject(new Error('no local directory picker is available'))
      }
      var injected = function () {
        return {
          pickLocal: pickLocal,
          loadEnvironment: function () {
            return request('work-environment/state', { headers: { accept: 'application/json' } })
          },
          listWsl: function (distroValue, linuxPathValue) {
            return request('work-environment/list', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ distro: distroValue, linuxPath: linuxPathValue }),
            })
          },
        }
      }
      // Every workspace directory-flow hole gets the local/WSL chooser. Each
      // hole is injected on its own: `workspace.picker.directoryFlow` (the
      // workspace-picker factory, DSH >= 0.2.2) does not exist on older
      // builds, and nesting it would keep the other holes from ever filling.
      DIRECTORY_FLOW_HOLES.forEach(function (hole) {
        ctx.slots.inject(hole, function () {
          return ctx.slots.register({
            name: hole,
            priority: -1000,
            locale: NS,
            inject: injected,
          }, WslDirectoryFlow)
        })
      })
    }

    /** Workspace directory-flow holes the chooser occupies (lowest priority renders). */
    var DIRECTORY_FLOW_HOLES = [
      'conversation.hero.workspace.directoryFlow',
      'sidebar.workspaces.directoryFlow',
      'workspace.picker.directoryFlow',
      'workspace.dialogs.directoryFlow',
    ]

    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
})
