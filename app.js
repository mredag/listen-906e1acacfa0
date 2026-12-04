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

function stamp(time) {
  const seconds = Math.floor(time);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function trackFile(mix) {
  return "audio/" + mix + (mix === "raw" ? ".wav" : ".mp3");
}

function position() {
  return loading ? loading.time : player.currentTime;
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
  if (loading) loading.time = target;
  if (player.readyState >= HTMLMediaElement.HAVE_METADATA) player.currentTime = target;
  showPosition(target);
}

function selectMix(mix) {
  const file = trackFile(mix);
  const state = {
    time: position(),
    resume: loading ? (loading.resume || !player.paused) : !player.paused && !player.ended,
    url: new URL(file, document.baseURI).href,
  };
  activeMix = mix;
  loading = state;
  el("active-mix").textContent = tracks[mix];
  const download = el("download");
  const extension = mix === "raw" ? "wav" : "mp3";
  download.href = file;
  download.download = tracks[mix] + "." + extension;
  download.textContent = "Download this " + extension.toUpperCase();
  if (loopStart === null) el("status").textContent = "";
  player.src = file;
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

function applyPending() {
  if (!loading || player.currentSrc !== loading.url || player.readyState < HTMLMediaElement.HAVE_METADATA) return;
  const target = loading.time;
  loading = null;
  player.currentTime = target;
  player.playbackRate = playbackSpeed;
  showPosition(target);
}

player.addEventListener("loadedmetadata", applyPending);
player.addEventListener("seeking", () => {
  if (loading || loopStart === null) return;
  if (player.currentTime < loopStart - .02 || player.currentTime >= loopStart + loopLength) setLoop(null);
});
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
loading = {time: initial, resume: false, url: new URL(trackFile(activeMix), document.baseURI).href};
showPosition(initial);
applyPending();
