"use strict";

const tracks = {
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
const chapters = [
  [0, 1, "10.07.19", "08:00:00"],
  [300.032, 2, "10.07.20", "08:04:58"],
  [600.064, 5, "10.07.21", "08:09:59"],
  [900.224, 3, "10.07.21 (1)", "08:14:59"],
  [1200.384, 4, "10.07.21 (2)", "08:19:58"],
];

const el = id => document.getElementById(id);
const player = el("audio");
const recordingLength = 1500.544;
const loopLength = 5;
let activeMix = "room";
let playbackSpeed = 1;
let loopStart = null;
let currentChapter = -1;
let loading = null;
let sourceRevision = 0;
let triedPlaybackRecovery = false;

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
  return !player.paused && loading.settledAt && drift >= 0 && drift < 2 ? player.currentTime : loading.time;
}

function showPosition(time) {
  el("clock").textContent = stamp(time);
  let index = 0;
  while (index + 1 < chapters.length && time >= chapters[index + 1][0]) index++;
  if (currentChapter === index) return;
  if (currentChapter !== -1) el("chapters").children[currentChapter].firstChild.removeAttribute("aria-current");
  el("chapters").children[index].firstChild.setAttribute("aria-current", "true");
  el("current-clip").textContent = chapters[index][1] + "-today.mp4";
  currentChapter = index;
}

function setLoop(start) {
  loopStart = start;
  el("loop").setAttribute("aria-pressed", String(start !== null));
  el("loop").textContent = start === null ? "Loop 5 seconds" : "Stop looping";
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
}

chapters.forEach(([start, clip, alias, camera]) => {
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
  primary.textContent = clip + "-today.mp4";
  const secondary = document.createElement("small");
  secondary.textContent = "WhatsApp Video 2026-12-03 at " + alias + ".mp4";
  names.append(primary, secondary);
  const clock = document.createElement("span");
  clock.className = "camera";
  clock.textContent = "Camera " + camera;
  button.append(time, names, clock);
  button.addEventListener("click", () => seek(start));
  li.append(button);
  el("chapters").append(li);
});

Object.entries(tracks).forEach(([key, name], index) => {
  const choice = document.createElement("label");
  choice.className = "choice";
  const radio = document.createElement("input");
  radio.type = "radio";
  radio.name = "mix";
  radio.value = key;
  radio.checked = key === activeMix;
  radio.addEventListener("change", () => selectMix(key));
  choice.append(radio, document.createTextNode(name));
  el(index < 4 ? "treatments" : "references").append(choice);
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
  const target = loading.time;
  if (player.seeking) return;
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
el("focus-jump").addEventListener("click", () => seek(787));
el("speed").addEventListener("change", event => {
  playbackSpeed = Number(event.target.value);
  player.defaultPlaybackRate = playbackSpeed;
  player.playbackRate = playbackSpeed;
});

const requested = Number(new URLSearchParams(location.search).get("t"));
const initial = Number.isFinite(requested) ? Math.max(0, Math.min(requested, recordingLength)) : 0;
holdPosition({time: initial, resume: false, url: new URL(trackFile(activeMix), document.baseURI).href});
showPosition(initial);
applyPending();
