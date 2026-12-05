"use strict";

const recording = window.listeningRecording || {};
const tracks = recording.tracks || {
  room: "Room dialogue",
  rx: "RX quiet detail",
  backing: "Learned backing",
  detail: "Gentle tonal cleanup",
  bc: "B + C",
  focus: "Dialogue focus",
  vocals: "Vocal blend",
  level: "Original at listening level",
  raw: "Original at recorded level",
};
const chapters = recording.chapters || [
  [0, 1, "10.07.19", "08:00:00"],
  [300.032, 2, "10.07.20", "08:04:58"],
  [600.064, 5, "10.07.21", "08:09:59"],
  [900.224, 3, "10.07.21 (1)", "08:14:59"],
  [1200.384, 4, "10.07.21 (2)", "08:19:58"],
].map(([start, number, alias, camera]) => ({
  start, file: number + "-today.mp4", alias: "WhatsApp Video 2026-12-03 at " + alias + ".mp4", camera,
}));
const primaryMixes = recording.primaryMixes || ["room", "bc", "rx", "backing", "detail"];
const mixNotes = {
  room: "Brings room voices forward and lowers sustained tones.",
  rx: "Keeps short sounds that can carry quiet consonants.",
  backing: "Reduces background patterns learned from the recording.",
  detail: "Keeps more room sound while reducing steady tones.",
  bc: "Combines dialogue isolation with reduction of repeating background sounds.",
  focus: "Uses two dialogue estimates to reduce music and room noise.",
  vocals: "Lowers instruments while retaining voices, including singing.",
  level: "The original mix with listening gain and peak protection.",
  raw: "The original samples at their recorded volume.",
};

const el = id => document.getElementById(id);
const player = el("audio");
const recordingLength = recording.duration || 1500.544;
let loopLength = 5;
let activeMix = "room";
let lastEnhanced = "room";
let playbackSpeed = 1;
let loopStart = null;
let currentChapter = -1;
let loading = null;
let sourceRevision = 0;
let triedPlaybackRecovery = false;
let previewTime = null;
let lastSave = 0;
const storageKey = "dialogue-player:" + (recording.id || "2026-12-03");

function readSaved() {
  try {
    return JSON.parse(localStorage.getItem(storageKey)) || {};
  } catch {
    return {};
  }
}

function savePosition(force = false) {
  const now = performance.now();
  if (!force && (player.paused || now - lastSave < 2000)) return;
  lastSave = now;
  const time = player.ended && !loading ? 0 : position();
  try {
    localStorage.setItem(storageKey, JSON.stringify({time, mix: activeMix, speed: playbackSpeed, lastEnhanced}));
  } catch {
    // Playback also works in browsers that disable on-device storage.
  }
}

function stamp(time) {
  const seconds = Math.floor(time);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function trackFile(mix) {
  return "audio/" + mix + (mix === "raw" ? ".wav" : ".mp3");
}

function position() {
  if (!loading) return player.currentTime;
  const drift = player.currentTime - loading.time;
  const confirmed = loading.settledAt && player.currentSrc === loading.url && !player.seeking;
  return confirmed && drift >= 0 && drift < 2 ? player.currentTime : loading.time;
}

function showPosition(time) {
  const displayed = Math.min(recordingLength, Math.max(0, previewTime ?? time));
  el("clock").textContent = stamp(displayed);
  const scrubber = el("scrubber");
  if (scrubber) {
    if (previewTime === null) scrubber.value = displayed;
    scrubber.setAttribute("aria-valuetext", stamp(displayed) + " of " + stamp(recordingLength));
    el("timeline")?.style.setProperty("--played", (displayed / recordingLength * 100) + "%");
  }
  let index = 0;
  while (index + 1 < chapters.length && displayed >= chapters[index + 1].start) index++;
  if (currentChapter === index) return;
  if (currentChapter !== -1) el("chapters").children[currentChapter].firstChild.removeAttribute("aria-current");
  el("chapters").children[index].firstChild.setAttribute("aria-current", "true");
  el("current-clip").textContent = chapters[index].file;
  currentChapter = index;
}

function setLoop(start) {
  loopStart = start;
  el("loop").setAttribute("aria-pressed", String(start !== null));
  el("loop").textContent = start === null ? "Loop " + loopLength + " seconds" : "Stop looping";
  el("status").textContent = start === null ? "" : "Looping " + stamp(start) + " to " + stamp(start + loopLength) + ".";
}

function seek(time, resetLoop = true) {
  const target = Math.max(0, Math.min(time, recordingLength));
  if (resetLoop) setLoop(null);
  const currentUrl = loading?.url || player.currentSrc || player.src;
  const resume = loading?.resume || !player.paused;
  holdPosition({time: target, url: currentUrl, resume});
  applyPending();
  showPosition(target);
  savePosition(true);
}

function syncPlayButton() {
  const button = el("play-toggle");
  if (!button) return;
  const playing = !player.paused && !player.ended;
  const label = playing ? "Pause" : "Play";
  button.dataset.playing = String(playing);
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-pressed", String(playing));
  (button.querySelector("[data-play-label]") || button).textContent = label;
}

function bindVolumeControls() {
  const range = el("volume");
  const mute = el("mute-toggle");
  if (!range || !mute) return;
  let lastAudible = player.volume || 1;
  function showDeviceVolume() {
    range.hidden = true;
    range.disabled = true;
    el("volume-label").hidden = true;
    el("volume-hint").hidden = false;
  }
  function setVolume(value) {
    try {
      player.volume = value;
      if (Math.abs(player.volume - value) < .005) return;
    } catch {
      // Some mobile devices only accept physical volume controls.
    }
    showDeviceVolume();
  }
  function sync() {
    if (player.volume > 0) lastAudible = player.volume;
    const silent = player.muted || player.volume === 0;
    const percent = Math.round(player.volume * 100);
    range.value = percent;
    range.setAttribute("aria-valuetext", percent + "%");
    mute.setAttribute("aria-pressed", String(silent));
  }
  // Probe before playback so hardware-only devices get appropriate controls immediately.
  const initial = player.volume;
  setVolume(initial < .5 ? 1 : .25);
  if (player.volume !== initial) setVolume(initial);
  range.addEventListener("input", () => {
    const value = range.valueAsNumber / 100;
    setVolume(value);
    if (!range.disabled && value > 0) player.muted = false;
    sync();
  });
  mute.addEventListener("click", () => {
    const silent = player.muted || player.volume === 0;
    if (silent && player.volume === 0) setVolume(lastAudible);
    player.muted = !silent;
    if (player.muted !== !silent) showDeviceVolume();
    sync();
  });
  player.addEventListener("volumechange", sync);
  sync();
}

function syncMixControls() {
  const radio = document.querySelector('input[name="mix"][value="' + activeMix + '"]');
  if (radio) radio.checked = true;
  if (el("mix-note")) el("mix-note").textContent = mixNotes[activeMix] || "";
  const compare = el("compare-original");
  if (!compare) return;
  const original = activeMix === "level" || activeMix === "raw";
  const action = original ? "Back to " + tracks[lastEnhanced] : "Compare original";
  compare.setAttribute("aria-pressed", String(original));
  compare.setAttribute("aria-label", action);
  (compare.querySelector("[data-compare-label]") || compare).textContent = action;
}

function selectMix(mix, recover = false) {
  const file = trackFile(mix);
  const stream = new URL(file, document.baseURI);
  if (recover) stream.searchParams.set("retry", String(Date.now()));
  const state = {
    time: position(),
    resume: recover || (loading ? (loading.resume || !player.paused) : !player.paused && !player.ended),
    url: stream.href,
  };
  sourceRevision++;
  triedPlaybackRecovery = recover;
  activeMix = mix;
  if (mix !== "raw" && mix !== "level") lastEnhanced = mix;
  syncMixControls();
  holdPosition(state);
  el("active-mix").textContent = tracks[mix];
  const download = el("download");
  const extension = mix === "raw" ? "wav" : "mp3";
  download.href = file;
  download.download = tracks[mix] + "." + extension;
  download.textContent = "Download this " + extension.toUpperCase();
  if (loopStart === null) el("status").textContent = "";
  player.src = stream.href;
  player.load();
  if (state.resume) {
    // Keep play() inside the switch gesture on mobile. The metadata handler
    // restores the saved position before the new track starts playing.
    player.play().catch(error => {
      if (activeMix === mix && player.currentSrc === state.url && error.name === "NotAllowedError") {
        state.resume = false;
        el("status").textContent = "Press play to continue.";
      }
    });
  }
  savePosition(true);
}

chapters.forEach(({start, file, alias, camera}) => {
  const li = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "chapter";
  button.dataset.start = String(start);
  const time = document.createElement("span");
  time.className = "clip-time";
  time.textContent = stamp(start);
  const names = document.createElement("span");
  names.className = "clip-names";
  const primary = document.createElement("strong");
  primary.textContent = file;
  names.append(primary);
  if (alias) {
    const secondary = document.createElement("small");
    secondary.textContent = alias;
    names.append(secondary);
  }
  const clock = document.createElement("span");
  clock.className = "camera";
  clock.textContent = "Camera " + camera;
  button.append(time, names, clock);
  button.addEventListener("click", () => seek(start));
  li.append(button);
  el("chapters").append(li);
});

Object.entries(tracks).forEach(([key, name]) => {
  const choice = document.createElement("label");
  choice.className = "choice";
  const radio = document.createElement("input");
  radio.type = "radio";
  radio.name = "mix";
  radio.value = key;
  radio.checked = key === activeMix;
  radio.addEventListener("change", () => selectMix(key));
  choice.append(radio, document.createTextNode(name));
  el(primaryMixes.includes(key) ? "treatments" : "references").append(choice);
});

function holdPosition(state) {
  loading = state;
  const tick = () => {
    if (state !== loading || player.error) return;
    if (performance.now() > state.deadline) {
      loading = null;
      showPosition(player.currentTime);
      if (Math.abs(player.currentTime - state.time) > 1) el("status").textContent = "The seek timed out. Use the playback bar to return to " + stamp(state.time) + ".";
      return;
    }
    applyPending();
    if (state === loading) setTimeout(tick, 120);
  };
  state.watch = tick;
}

function applyPending(event) {
  if (!loading || player.currentSrc !== loading.url || player.readyState < HTMLMediaElement.HAVE_METADATA) return;
  if (!loading.deadline) {
    loading.deadline = performance.now() + 12000;
    setTimeout(loading.watch, 120);
  }
  if (player.seeking) return;
  // A pause during seek verification freezes the frame the listener reached.
  // Retrying the original target here would rewind a fraction of the phrase.
  if (player.paused && loading.settledAt) loading.time = position();
  const target = loading.time;
  // WebKit can report the previous frame (often 0.01s) while a remote range
  // request is still resolving. Carry the target through rapid mix changes.
  if (event?.type === "seeked") loading.requestedSeek = false;
  const drift = player.currentTime - target;
  const now = performance.now();
  if (drift >= -.025 && drift <= (player.paused ? .025 : Math.max(.6, playbackSpeed))) {
    if (!loading.settledAt && target > .025 && event?.type !== "seeked" && player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
    loading.settledAt ||= now;
    if (now - loading.settledAt < 380) return;
    loading = null;
    player.playbackRate = playbackSpeed;
    showPosition(player.currentTime);
    return;
  }
  loading.settledAt = 0;
  if (now - (loading.lastAttempt ?? -Infinity) < 250) return;
  loading.lastAttempt = now;
  loading.requestedSeek = true;
  player.currentTime = target;
}

for (const name of ["loadedmetadata", "loadeddata", "seeked", "canplay", "progress"]) {
  player.addEventListener(name, applyPending);
}
player.addEventListener("seeking", () => {
  if ((loading?.nativeControl || loading?.settledAt) && !loading.requestedSeek) loading = null;
  if (loading || loopStart === null) return;
  if (player.currentTime < loopStart - .02 || player.currentTime >= loopStart + loopLength) setLoop(null);
});
player.addEventListener("play", () => {
  if (triedPlaybackRecovery || location.protocol === "file:") return;
  const revision = sourceRevision;
  const start = position();
  // WebKit can stall at the first frame of a canceled range transfer. Retry
  // only this source, once, if a play request produces no audible progress.
  setTimeout(() => {
    if (revision !== sourceRevision || triedPlaybackRecovery || player.paused || player.error) return;
    if (player.readyState < HTMLMediaElement.HAVE_FUTURE_DATA && Math.abs(position() - start) < .06) {
      selectMix(activeMix, true);
    }
  }, 5000);
});
for (const name of ["pointerdown", "keydown"]) {
  player.addEventListener(name, () => { if (loading) loading.nativeControl = true; });
}
player.addEventListener("ratechange", () => {
  if (loading) return;
  playbackSpeed = player.playbackRate;
  if (player.defaultPlaybackRate !== playbackSpeed) player.defaultPlaybackRate = playbackSpeed;
  const menu = el("speed");
  const value = String(playbackSpeed);
  if (![...menu.options].some(option => option.value === value)) {
    menu.add(new Option(value + "×", value));
  }
  menu.value = value;
});
player.addEventListener("timeupdate", () => {
  if (loading) return;
  if (!player.paused && loopStart !== null && player.currentTime >= loopStart + loopLength) {
    seek(loopStart, false);
    return;
  }
  showPosition(player.currentTime);
  savePosition();
});
player.addEventListener("ended", () => {
  if (loopStart === null) return;
  seek(loopStart, false);
  player.play().catch(() => { el("status").textContent = "Press play to continue the loop."; });
});
player.addEventListener("error", () => {
  if (loading && loading.url !== player.currentSrc) return;
  if (loading) loading.resume = false;
  el("status").textContent = "This audio could not load. Try the download link or select another mix.";
});

el("loop").addEventListener("click", () => {
  if (loopStart !== null) {
    setLoop(null);
    return;
  }
  const start = Math.min(position(), recordingLength - loopLength);
  setLoop(start);
  seek(start, false);
});
el("focus-jump")?.addEventListener("click", () => seek(recording.focusStart ?? 787));
el("speed").addEventListener("change", event => {
  playbackSpeed = Number(event.target.value);
  player.defaultPlaybackRate = playbackSpeed;
  player.playbackRate = playbackSpeed;
  savePosition(true);
});

const scrubber = el("scrubber");
if (scrubber) {
  scrubber.min = 0;
  scrubber.max = recordingLength;
  scrubber.step = .1;
  scrubber.addEventListener("input", () => {
    previewTime = scrubber.valueAsNumber;
    showPosition(previewTime);
  });
  scrubber.addEventListener("change", () => {
    const target = scrubber.valueAsNumber;
    previewTime = null;
    seek(target);
  });
  scrubber.addEventListener("pointercancel", () => {
    previewTime = null;
    showPosition(position());
  });
  scrubber.addEventListener("keydown", event => {
    const direction = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1}[event.key];
    if (!direction) return;
    event.preventDefault();
    previewTime = null;
    seek(position() + direction * (event.shiftKey ? 5 : 1));
  });
}
el("skip-back")?.addEventListener("click", () => seek(position() - 5));
el("skip-ahead")?.addEventListener("click", () => seek(position() + 5));
el("compare-original")?.addEventListener("click", () => {
  selectMix(activeMix === "raw" || activeMix === "level" ? lastEnhanced : "level");
});
el("loop-duration")?.addEventListener("change", event => {
  loopLength = Number(event.target.value);
  if (loopStart === null) setLoop(null);
  else {
    setLoop(Math.min(loopStart, recordingLength - loopLength));
    seek(loopStart, false);
  }
});
el("play-toggle")?.addEventListener("click", () => {
  if (!player.paused && !player.ended) {
    if (loading) loading.resume = false;
    player.pause();
    return;
  }
  if (player.ended || position() >= recordingLength - .02) seek(loopStart ?? 0, false);
  if (loading) loading.resume = true;
  player.play().catch(error => {
    if (error.name === "AbortError") return;
    if (loading) loading.resume = false;
    syncPlayButton();
    el("status").textContent = "Press Play to continue.";
  });
});
for (const event of ["play", "pause", "ended", "emptied"]) player.addEventListener(event, syncPlayButton);
player.addEventListener("pause", () => savePosition(true));
window.addEventListener("pagehide", () => savePosition(true));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") savePosition(true);
});

const saved = readSaved();
const requested = new URLSearchParams(location.search).get("t");
const linkedTime = requested !== null && requested.trim() !== "" && Number.isFinite(Number(requested));
const savedTime = Number.isFinite(saved.time) ? saved.time : 0;
const initial = Math.max(0, Math.min(recordingLength, linkedTime ? Number(requested) : savedTime));
const savedMix = Object.hasOwn(tracks, saved.mix) ? saved.mix : activeMix;
if (Object.hasOwn(tracks, saved.lastEnhanced) && !["raw", "level"].includes(saved.lastEnhanced)) {
  lastEnhanced = saved.lastEnhanced;
}
if ([...el("speed").options].some(option => Number(option.value) === saved.speed)) {
  playbackSpeed = saved.speed;
  el("speed").value = String(saved.speed);
  player.defaultPlaybackRate = saved.speed;
  player.playbackRate = saved.speed;
}
holdPosition({time: initial, resume: false, url: new URL(trackFile(activeMix), document.baseURI).href});
showPosition(initial);
if (savedMix !== activeMix) selectMix(savedMix);
syncMixControls();
syncPlayButton();
bindVolumeControls();
if (el("total-time")) el("total-time").textContent = stamp(recordingLength);
applyPending();
document.documentElement.classList.add("enhanced");
