'use strict';

import {explanationFields} from './explanation.mjs';

const $ = selector => document.querySelector(selector);
const activeStates = new Set(['submitting', 'queued', 'processing', 'submission_unknown']);
const labels = {submitting: '分析中', submission_unknown: '未完成', queued: '分析中', processing: '分析中', completed: '已完成', failed: '分析失败'};
const state = {videos: [], video: null, analysis: null, segments: [], sequence: 0, timer: null, pollGeneration: 0, pollPaused: false, analysisError: '', uploading: false, submitting: false};
const player = $('#player');
const emotionSeek = $('#emotion-seek');
const playerShell = $('.player-shell');
let playbackFrame = 0;
let activeSegmentIndex = -1;
let scrubPointer = null;
let resumeAfterScrub = false;
const playerIcons = {
  play: '<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="4"/>',
  sound: '<path d="M11 5 6 9H3v6h3l5 4zM15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  muted: '<path d="M11 5 6 9H3v6h3l5 4zM16 9l5 6m0-6-5 6"/>'
};
function paletteForSegments(segments) {
  const tags = [...new Set(segments.map(segment => segment.primary_tag))].sort();
  // Spread complete labels across the hue wheel; sorting keeps redraws stable.
  return new Map(tags.map((tag, index) => [
    tag,
    `hsl(${index * 360 / tags.length} 68% ${index % 2 ? 62 : 44}%)`,
  ]));
}

function mergeEmotionSegments(segments) {
  if (!Array.isArray(segments)) return [];
  const ordered = segments.filter(segment => segment &&
    Number.isFinite(segment.start_seconds) && Number.isFinite(segment.end_seconds) &&
    segment.start_seconds >= 0 && segment.end_seconds > segment.start_seconds
  ).sort((a, b) => a.start_seconds - b.start_seconds);
  const merged = [];
  for (const segment of ordered) {
    const label = String(segment.primary_tag || '').trim() || '未标注';
    const previous = merged[merged.length - 1];
    // Allow floating-point rounding at a shared boundary, without filling real gaps.
    const tolerance = Number.EPSILON * Math.max(1, segment.start_seconds, previous?.end_seconds || 0) * 4;
    if (previous && previous.primary_tag === label && segment.start_seconds <= previous.end_seconds + tolerance) {
      previous.end_seconds = Math.max(previous.end_seconds, segment.end_seconds);
      previous.members.push(segment);
    } else {
      merged.push({start_seconds: segment.start_seconds, end_seconds: segment.end_seconds, primary_tag: label, members: [segment]});
    }
  }
  return merged;
}

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = String(text);
  if (className) element.className = className;
  return element;
}

function time(value) {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}

function notice(message = '') {
  $('#notice').textContent = message;
  $('#notice').hidden = !message;
}

async function api(path, options = {}) {
  const response = await fetch(path, options);
  const body = await response.json().catch(() => null);
  if (!response.ok || body === null) {
    const detail = body?.detail;
    const error = new Error(typeof detail === 'string' ? detail : detail?.message || `请求失败（HTTP ${response.status}）`);
    const retry = response.headers.get('Retry-After');
    const milliseconds = /^\d+$/.test(retry || '') ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
    error.retryDelay = Number.isFinite(milliseconds) ? Math.max(5000, milliseconds) : 5000;
    error.status = response.status;
    throw error;
  }
  return body;
}

function jsonOptions(body) {
  return {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)};
}

function stopPolling() {
  state.pollGeneration += 1;
  clearTimeout(state.timer);
  state.timer = null;
}

function renderLibrary() {
  const filter = $('#search').value.trim().toLocaleLowerCase();
  const videos = state.videos.filter(video => video.filename.toLocaleLowerCase().includes(filter));
  $('#library-count').textContent = filter ? `${videos.length} / ${state.videos.length} 个视频` : `${videos.length} 个视频`;
  $('#video-list').replaceChildren();
  if (!videos.length) $('#video-list').append(node('p', filter ? '没有匹配的视频。' : '视频库为空，上传后会保存在这里。', 'empty-copy'));
  for (const video of videos) {
    const button = node('button', undefined, 'video-item');
    button.type = 'button';
    button.dataset.videoId = video.id;
    button.setAttribute('aria-pressed', String(video.id === state.video?.id));
    button.append(node('strong', video.filename), node('span', `${time(video.duration)} · ${(video.size_bytes / 1_000_000).toFixed(1)} MB · ${labels[video.analysis_status] || '未分析'}`));
    button.addEventListener('click', () => selectVideo(video.id).catch(error => notice(error.message)));
    $('#video-list').append(button);
  }
}

async function refreshLibrary() {
  state.videos = await api('/api/videos');
  renderLibrary();
}

async function selectVideo(id) {
  stopPolling();
  const sequence = ++state.sequence;
  const video = await api(`/api/videos/${id}`);
  if (sequence !== state.sequence) return;
  const changed = state.video?.id !== id;
  state.video = video;
  if (changed) {
    cancelScrub();
    player.pause();
    player.src = `/api/videos/${id}/stream`;
    $('#playback-error').hidden = true;
  }
  player.hidden = false;
  $('#player-empty').hidden = true;
  $('#video-title').textContent = video.filename;
  $('#video-meta').textContent = `${time(video.duration)} · ${(video.size_bytes / 1_000_000).toFixed(1)} MB · ${new Date(video.created_at).toLocaleString()}`;
  state.analysis = video.analyses[0] || null;
  renderLibrary();
  renderHistory();
  selectAnalysis(state.analysis?.id);
}

function renderHistory() {
  const select = $('#analysis-history');
  const analyses = state.video?.analyses || [];
  select.replaceChildren();
  select.disabled = !analyses.length;
  if (!analyses.length) select.append(new Option('暂无记录', ''));
  for (const analysis of analyses) {
    select.append(new Option(`${new Date(analysis.created_at).toLocaleString()} · ${labels[analysis.status] || analysis.status}`, analysis.id));
  }
  if (state.analysis) select.value = state.analysis.id;
}

function selectAnalysis(id) {
  stopPolling();
  state.analysisError = '';
  state.pollPaused = false;
  state.analysis = state.video?.analyses.find(analysis => analysis.id === id) || null;
  if (state.analysis) {
    $('#analysis-history').value = state.analysis.id;
    const options = state.analysis.options;
    $('#language').value = options.language;
  }
  renderAnalysis();
  if (state.analysis && ['queued', 'processing', 'submitting'].includes(state.analysis.status)) startPolling();
}

function updateAnalysis(analysis) {
  state.analysisError = '';
  const index = state.video.analyses.findIndex(item => item.id === analysis.id);
  if (index < 0) state.video.analyses.unshift(analysis);
  else state.video.analyses[index] = analysis;
  state.analysis = analysis;
  const video = state.videos.find(item => item.id === state.video.id);
  if (video) video.analysis_status = state.video.analyses[0]?.status;
  renderHistory();
  renderLibrary();
  renderAnalysis();
}

function renderControls() {
  const ongoing = state.video?.analyses.find(item => activeStates.has(item.status));
  const running = ongoing && ongoing.status !== 'submission_unknown';
  const canResume = running && state.pollPaused && ongoing.id === state.analysis?.id;
  const analyzing = state.submitting || (running && !canResume);
  $('#analyze').disabled = !state.video || !!analyzing;
  $('#analyze').textContent = analyzing ? '分析中…' : canResume ? '重新查询' : state.video?.analyses.length ? '重新分析' : '开始分析';
  $('#analyze').setAttribute('aria-busy', String(!!analyzing));
  $('#language').disabled = !state.video || !!ongoing || state.submitting;
  const error = !state.submitting && (state.analysisError || state.analysis?.error || (state.analysis?.status === 'failed' ? '分析失败' : ''));
  const feedback = $('#analysis-feedback');
  const message = error ? analysisErrorMessage(error) : '';
  if (feedback.textContent !== message) feedback.textContent = message;
  feedback.hidden = !message;
  renderSummary();
}

function analysisErrorMessage(error) {
  const message = String(error?.message || error);
  if (/FINNOX_API_TOKEN|未配置.*token/i.test(message)) return '请配置 API Token';
  if ([401, 403].includes(error?.status) || /认证|鉴权|权限|unauthorized|forbidden|invalid.?token/i.test(message)) return '认证失败';
  if (error?.status === 429 || error?.status >= 500 || /无法连接|连接失败|网络|超时|服务繁忙|暂未获取|无效响应|响应结构|fetch|network|load failed|time.?out|unavailable|overload|rate.?limit|\b(?:429|5\d{2})\b/i.test(message)) return '服务繁忙';
  return '分析失败';
}

function renderSummary() {
  const analysis = state.analysis;
  const result = analysis?.status === 'completed' ? analysis.response?.result : null;
  const text = result ? String(result.summary || '本次结果未提供摘要。') : state.submitting ? '分析中，请稍候…' : analysis ? '分析完成后显示视频摘要。' : '选择视频并开始分析，即可查看摘要与片段详情。';
  const summary = $('#summary');
  if (summary.textContent !== text) summary.textContent = text;
  summary.classList.toggle('empty-copy', !result);
}

function renderAnalysis() {
  const analysis = state.analysis;
  const result = analysis?.status === 'completed' ? analysis.response?.result : null;
  $('#result-settings').textContent = analysis ? `结果语言：${analysis.options.language === 'zh' ? '中文' : 'English'}` : '';
  const intent = result?.speaker_intent;
  $('#intent-label').textContent = String(intent?.label || '暂未提供');
  $('#intent-explanation').textContent = String(intent?.explanation || '');
  $('#intent-confidence').textContent = typeof intent?.confidence === 'number' && Number.isFinite(intent.confidence)
    ? `置信度 ${Math.min(1, Math.max(0, intent.confidence)).toFixed(2)}` : '';
  state.segments = mergeEmotionSegments(result?.segments);
  renderTimeline();
  renderSegments();
  syncPlayback();
  renderControls();
}

function playbackDuration() {
  if (!state.video) return 0;
  return Number.isFinite(player.duration) && player.duration > 0 ? player.duration : state.video.duration;
}

function canSeek() {
  return !!state.video && player.readyState >= 1 && !player.error && playbackDuration() > 0;
}

function seek(seconds) {
  if (!canSeek() || !Number.isFinite(seconds)) return;
  player.currentTime = Math.max(0, Math.min(seconds, playbackDuration()));
  syncPlayback();
}

function renderTimeline() {
  const segments = state.segments;
  const palette = paletteForSegments(segments);
  const duration = playbackDuration();
  $('#timeline').replaceChildren();
  $('#legend').replaceChildren();
  $('#segment-count').textContent = segments.length
    ? `情绪时间线 · ${segments.length} 段连续情绪 · 拖动进度条回放`
    : state.analysis?.status === 'completed' ? '本次结果未提供情绪片段。'
      : state.video ? '分析后，情绪片段将显示在播放进度条上。' : '选择视频后可播放并分析。';
  const seen = new Set();
  for (const segment of segments) {
    const start = Math.min(segment.start_seconds, duration);
    const end = Math.min(segment.end_seconds, duration);
    if (duration <= 0 || end <= start) continue;
    const label = String(segment.primary_tag || '未标注');
    const color = palette.get(label);
    const band = node('span');
    band.style.left = `${start / duration * 100}%`;
    band.style.width = `${(end - start) / duration * 100}%`;
    band.style.backgroundColor = color;
    $('#timeline').append(band);
    if (!seen.has(label)) {
      const item = node('span');
      const swatch = node('i');
      swatch.style.backgroundColor = color;
      item.append(swatch, document.createTextNode(label));
      $('#legend').append(item);
      seen.add(label);
    }
  }
}

function renderSegments() {
  activeSegmentIndex = -1;
  renderSegmentDetails(null);
  $('#segments').replaceChildren();
  if (!state.segments.length) $('#segments').append(node('p', '暂无片段。', 'empty-copy'));
  for (const [index, segment] of state.segments.entries()) {
    const article = node('button', undefined, 'segment');
    article.type = 'button';
    article.dataset.index = index;
    article.setAttribute('aria-pressed', 'false');
    article.addEventListener('click', () => seek(segment.start_seconds));
    const timing = node('span', `${time(segment.start_seconds)} – ${time(segment.end_seconds)}`, 'segment-time');
    const label = node('span', segment.primary_tag || '未标注', 'segment-label');
    article.append(timing, label);
    $('#segments').append(article);
  }
}

function renderSegmentDetails(segment) {
  $('#detail-context').textContent = segment ? `${time(segment.start_seconds)} – ${time(segment.end_seconds)} · ${segment.primary_tag || '未标注'}` : '选择情绪片段查看详情';
  const fields = {visual: '视觉', audio: '音频', text: '文本', combined: '综合'};
  const memberDetails = (segment?.members || []).map(explanationFields);
  for (const [key, label] of Object.entries(fields)) {
    const descriptions = new Set();
    for (const detail of memberDetails) {
      if (detail[key]) descriptions.add(detail[key]);
    }
    const text = [...descriptions].join('\n\n');
    const element = $(`#${key}-evidence`);
    element.textContent = text || `暂未提供${label}说明。`;
    element.classList.toggle('empty-copy', !text);
  }
}

function setPlayerButton(selector, icon, label) {
  const button = $(selector);
  if (button.dataset.icon !== icon) {
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${playerIcons[icon]}</svg>`;
    button.dataset.icon = icon;
  }
  button.setAttribute('aria-label', label);
  button.title = label;
}

function syncPlayback() {
  const duration = playbackDuration();
  const position = Math.min(duration, Math.max(0, player.currentTime || 0));
  const percent = duration ? position / duration * 100 : 0;
  const index = state.segments.findIndex(segment => position >= segment.start_seconds && position < segment.end_seconds);
  const segment = state.segments[index];
  const label = segment ? String(segment.primary_tag || '未标注') : '';
  if (index !== activeSegmentIndex) {
    document.querySelectorAll('.segment').forEach(element => {
      const active = Number(element.dataset.index) === index;
      element.classList.toggle('active', active);
      element.setAttribute('aria-pressed', String(active));
    });
    activeSegmentIndex = index;
    renderSegmentDetails(segment);
  }
  $('#player-controls').hidden = !state.video;
  $('#emotion-playhead').style.left = `${percent}%`;
  $('#seek-played').style.width = `${percent}%`;
  const buffered = player.buffered.length ? player.buffered.end(player.buffered.length - 1) : 0;
  $('#seek-buffer').style.width = `${duration ? Math.min(buffered / duration * 100, 100) : 0}%`;
  $('#player-time').textContent = `${time(position)} / ${time(duration)}`;
  emotionSeek.setAttribute('aria-valuemax', String(duration));
  emotionSeek.setAttribute('aria-valuenow', position.toFixed(2));
  emotionSeek.setAttribute('aria-valuetext', `${time(position)} / ${time(duration)}${label ? ` · ${label}` : ''}`);
  emotionSeek.setAttribute('aria-disabled', String(!canSeek()));
  for (const selector of ['#play-button', '#mute-button', '#volume-control', '#rate-select']) $(selector).disabled = !canSeek();
  setPlayerButton('#play-button', player.paused || player.ended ? 'play' : 'pause', player.paused || player.ended ? '播放' : '暂停');
  const muted = player.muted || player.volume === 0;
  setPlayerButton('#mute-button', muted ? 'muted' : 'sound', muted ? '取消静音' : '静音');
  $('#mute-button').setAttribute('aria-pressed', String(muted));
  $('#volume-control').value = player.muted ? 0 : player.volume;
  $('#rate-select').value = String(player.playbackRate);
  $('#fullscreen-button').hidden = !document.fullscreenEnabled;
  $('#fullscreen-button').disabled = !state.video;
  const fullscreen = document.fullscreenElement === playerShell;
  $('#fullscreen-button').setAttribute('aria-label', fullscreen ? '退出全屏' : '全屏');
  $('#fullscreen-button').setAttribute('aria-pressed', String(fullscreen));
  $('#fullscreen-button').title = fullscreen ? '退出全屏' : '全屏';
}

async function playVideo() {
  const sequence = state.sequence;
  try { await player.play(); }
  catch (error) {
    if (sequence === state.sequence && error.name !== 'AbortError') notice('视频暂时无法播放，请确认浏览器支持此视频编码。');
  }
}

function togglePlayback() {
  if (!canSeek()) return;
  if (player.paused || player.ended) void playVideo();
  else player.pause();
}

function animatePlayback() {
  cancelAnimationFrame(playbackFrame);
  function tick() {
    syncPlayback();
    if (!player.paused && !player.ended) playbackFrame = requestAnimationFrame(tick);
  }
  playbackFrame = requestAnimationFrame(tick);
}

function timeAtPointer(clientX) {
  const rect = emotionSeek.getBoundingClientRect();
  return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))) * playbackDuration();
}

function showSeekTooltip(clientX) {
  if (!canSeek()) return;
  const position = timeAtPointer(clientX);
  const segment = state.segments.find(item => position >= item.start_seconds && position < item.end_seconds);
  const tooltip = $('#seek-tooltip');
  tooltip.textContent = `${time(position)}${segment?.primary_tag ? ` · ${segment.primary_tag}` : ''}`;
  tooltip.hidden = false;
  const rect = emotionSeek.getBoundingClientRect();
  const half = tooltip.offsetWidth / 2;
  tooltip.style.left = `${Math.max(half, Math.min(rect.width - half, clientX - rect.left))}px`;
}

function cancelScrub() {
  const pointer = scrubPointer;
  scrubPointer = null;
  resumeAfterScrub = false;
  if (pointer !== null && emotionSeek.hasPointerCapture(pointer)) emotionSeek.releasePointerCapture(pointer);
  $('#seek-tooltip').hidden = true;
}

function finishScrub(event) {
  if (event.pointerId !== scrubPointer) return;
  if (event.type === 'pointerup') seek(timeAtPointer(event.clientX));
  const resume = resumeAfterScrub;
  cancelScrub();
  if (resume && canSeek()) void playVideo();
}

function startPolling() {
  stopPolling();
  state.pollPaused = false;
  state.analysisError = '';
  renderControls();
  const sequence = state.sequence;
  const id = state.analysis?.id;
  const started = Date.now();
  const generation = state.pollGeneration;
  const current = () => generation === state.pollGeneration && sequence === state.sequence && id === state.analysis?.id;
  async function poll() {
    if (!current()) return;
    let delay = 5000;
    try {
      const analysis = await api(`/api/analyses/${id}`);
      if (!current()) return;
      updateAnalysis(analysis);
      if (!['queued', 'processing', 'submitting'].includes(analysis.status)) return;
    } catch (error) {
      if (!current()) return;
      state.pollPaused = [401, 403, 404, 422].includes(error.status);
      state.analysisError = error;
      renderControls();
      delay = error.retryDelay || 5000;
      if (state.pollPaused) return;
    }
    if (Date.now() - started >= 30 * 60 * 1000) {
      state.pollPaused = true;
      state.analysisError = '服务繁忙';
      renderControls();
      return;
    }
    if (current()) state.timer = setTimeout(poll, delay);
  }
  void poll();
}

async function submitAnalysis(retry = false) {
  if (!state.video || state.submitting) return;
  const sequence = state.sequence;
  const videoId = state.video.id;
  const analysisId = state.analysis?.id;
  state.submitting = true;
  state.analysisError = '';
  state.pollPaused = false;
  renderControls();
  notice();
  try {
    const options = {language: $('#language').value};
    const analysis = retry ? await api(`/api/analyses/${analysisId}/retry`, {method: 'POST'}) : await api(`/api/videos/${videoId}/analyses`, jsonOptions(options));
    if (sequence !== state.sequence) return;
    updateAnalysis(analysis);
    if (['queued', 'processing', 'submitting'].includes(analysis.status)) startPolling();
  } catch (error) {
    if (sequence === state.sequence) {
      await selectVideo(videoId).catch(() => {});
      if (state.video?.id === videoId) state.analysisError = error;
    }
  } finally {
    state.submitting = false;
    renderControls();
  }
}

function renderUploadSelection() {
  const file = $('#video-file').files[0];
  $('#upload-prompt').textContent = file ? '已选择视频' : '选择或拖入视频';
  $('#file-name').textContent = file?.name || 'MP4、WebM 等 · 最大 100 MB';
}

$('#upload-form').addEventListener('submit', async event => {
  event.preventDefault();
  const file = $('#video-file').files[0];
  if (!file || state.uploading) return;
  if (!file.size || file.size > 100_000_000) { notice('请选择不超过 100 MB 的非空视频。'); return; }
  state.uploading = true;
  $('#upload').disabled = true;
  $('#upload').textContent = '正在上传…';
  notice();
  try {
    const form = new FormData();
    form.append('file', file);
    const video = await api('/api/videos', {method: 'POST', body: form});
    $('#upload-form').reset();
    renderUploadSelection();
    await refreshLibrary();
    await selectVideo(video.id);
  } catch (error) { notice(error.message); }
  finally { state.uploading = false; $('#upload').disabled = false; $('#upload').textContent = '上传'; }
});

$('#video-file').addEventListener('change', renderUploadSelection);
for (const eventName of ['dragenter', 'dragover']) $('#dropzone').addEventListener(eventName, event => { event.preventDefault(); $('#dropzone').classList.add('drag-over'); });
for (const eventName of ['dragleave', 'drop']) $('#dropzone').addEventListener(eventName, event => { event.preventDefault(); $('#dropzone').classList.remove('drag-over'); });
$('#dropzone').addEventListener('drop', event => {
  if (event.dataTransfer.files.length !== 1) { notice('请每次选择一个视频。'); return; }
  $('#video-file').files = event.dataTransfer.files;
  $('#video-file').dispatchEvent(new Event('change'));
});
$('#search').addEventListener('input', renderLibrary);
$('#analysis-history').addEventListener('change', event => selectAnalysis(event.target.value));
$('#analysis-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!state.video || state.submitting) return;
  const ongoing = state.video.analyses.find(item => activeStates.has(item.status));
  if (ongoing) {
    if (state.analysis?.id !== ongoing.id) selectAnalysis(ongoing.id);
    if (ongoing.status === 'submission_unknown') void submitAnalysis(true);
    else startPolling();
  } else {
    void submitAnalysis();
  }
});
for (const event of ['timeupdate', 'seeking', 'seeked', 'durationchange', 'progress', 'volumechange', 'ratechange', 'ended']) player.addEventListener(event, syncPlayback);
player.addEventListener('loadedmetadata', () => { renderTimeline(); syncPlayback(); });
player.addEventListener('play', animatePlayback);
player.addEventListener('pause', () => { cancelAnimationFrame(playbackFrame); syncPlayback(); });
player.addEventListener('error', () => {
  if (player.getAttribute('src')) $('#playback-error').hidden = false;
  cancelAnimationFrame(playbackFrame);
  syncPlayback();
});
player.addEventListener('click', togglePlayback);
$('#play-button').addEventListener('click', togglePlayback);
$('#mute-button').addEventListener('click', () => {
  if (player.muted || player.volume === 0) { player.muted = false; if (!player.volume) player.volume = .5; }
  else player.muted = true;
  syncPlayback();
});
$('#volume-control').addEventListener('input', event => {
  player.volume = Number(event.target.value);
  player.muted = player.volume === 0;
  syncPlayback();
});
$('#rate-select').addEventListener('change', event => { player.playbackRate = Number(event.target.value); });
$('#fullscreen-button').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement === playerShell) await document.exitFullscreen();
    else await playerShell.requestFullscreen();
  } catch { notice('浏览器未能进入全屏，请稍后重试。'); }
});
document.addEventListener('fullscreenchange', syncPlayback);
emotionSeek.addEventListener('pointerdown', event => {
  if (!canSeek() || event.button !== 0 || scrubPointer !== null) return;
  event.preventDefault();
  emotionSeek.focus({preventScroll: true});
  scrubPointer = event.pointerId;
  resumeAfterScrub = !player.paused;
  player.pause();
  emotionSeek.setPointerCapture(event.pointerId);
  seek(timeAtPointer(event.clientX));
  showSeekTooltip(event.clientX);
});
emotionSeek.addEventListener('pointermove', event => {
  if (scrubPointer !== null && event.pointerId !== scrubPointer) return;
  if (scrubPointer !== null) seek(timeAtPointer(event.clientX));
  showSeekTooltip(event.clientX);
});
emotionSeek.addEventListener('pointerleave', () => { if (scrubPointer === null) $('#seek-tooltip').hidden = true; });
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) emotionSeek.addEventListener(event, finishScrub);
emotionSeek.addEventListener('keydown', event => {
  if (!canSeek()) return;
  const steps = {ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -playbackDuration() / 10, PageUp: playbackDuration() / 10};
  if (event.key === 'Home' || event.key === 'End' || event.key in steps) {
    event.preventDefault();
    seek(event.key === 'Home' ? 0 : event.key === 'End' ? playbackDuration() : player.currentTime + steps[event.key]);
  } else if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    togglePlayback();
  }
});
window.addEventListener('pagehide', () => { stopPolling(); cancelScrub(); cancelAnimationFrame(playbackFrame); });
window.addEventListener('beforeunload', event => { if (state.uploading) { event.preventDefault(); event.returnValue = ''; } });

async function init() {
  renderUploadSelection();
  syncPlayback();
  try {
    const config = await api('/api/config');
    if (!config.configured) notice('服务端尚未配置 Finnox Token。请按 README 完成配置后重启，视频上传与本地浏览可先使用。');
    await refreshLibrary();
    if (state.videos.length) await selectVideo(state.videos[0].id);
  } catch (error) { notice(error.message); }
}
void init();
