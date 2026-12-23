import { toSound, Listener, secondsFor, MAX_BYTES } from './sound.js';
import { pack, unpack, toCode, fromCode, textBytes, LOCK_BYTES, OPEN_BYTES } from './lock.js';

const $ = (id) => document.getElementById(id);
const CODE_BYTES = 900; // more than this makes the squares too small to scan

/* ---------- messages ---------- */

const clock = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function add(text, about, mine) {
  const li = document.createElement('li');
  li.className = mine ? 'mine' : '';
  li.append(Object.assign(document.createElement('p'), { textContent: text }), Object.assign(document.createElement('small'), { textContent: `${clock()}, ${about}` }));
  $('messages').append(li);
  li.scrollIntoView({ block: 'nearest' });
  return li;
}

async function receive(bytes, how) {
  const got = await unpack(bytes, $('password').value);
  if (got.text !== undefined) return add(got.text, `${how}, ${got.locked ? 'locked with your password' : 'not locked'}`);
  if (got.problem === 'unknown') return add('Something arrived, but it is not a message this version can read.', how);
  const li = add($('password').value ? 'A locked message arrived. Your password does not open it.' : 'A locked message arrived. Type the shared password to read it.', how);
  const again = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Try again' });
  again.onclick = async () => {
    const next = await unpack(bytes, $('password').value);
    if (next.text === undefined) return $('password').focus();
    li.firstElementChild.textContent = next.text;
    li.children[1].textContent = `${clock()}, ${how}, locked with your password`;
    again.remove();
  };
  li.append(document.createElement('br'), again);
}

/* ---------- listening ---------- */

let audio = null, ears = null, speaking = false, wave = [];
async function sound() {
  audio ??= new AudioContext();
  if (audio.state !== 'running') await audio.resume();
  return audio;
}
function hear(text, kind = '') {
  $('hearing').textContent = text;
  $('hearing').className = kind;
}
function draw() {
  const canvas = $('wave'), g = canvas.getContext('2d'), { width, height } = canvas;
  g.clearRect(0, 0, width, height);
  g.fillStyle = '#1c1d1a';
  wave.forEach((v, i) => { const h = Math.max(2, v * (height - 8)); g.fillRect(width - (wave.length - i) * 10, height - h, 6, h); });
}

async function startListening() {
  $('listen').disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    const context = await sound();
    await context.audioWorklet.addModule('microphone.js');
    const source = context.createMediaStreamSource(stream), node = new AudioWorkletNode(context, 'microphone', { numberOfOutputs: 0 });
    let timer;
    const idle = () => hear('Listening.');
    const listener = new Listener(context.sampleRate, {
      onStart: (seconds) => { hear('Receiving a message.', 'busy'); clearTimeout(timer); timer = setTimeout(idle, seconds * 1000 + 2000); },
      onBytes: (bytes) => { clearTimeout(timer); idle(); receive(bytes, 'by sound'); },
      onLost: () => { clearTimeout(timer); hear('A message was too noisy to read. Ask them to play it again, closer.', 'problem'); },
    });
    node.port.onmessage = ({ data }) => {
      const loud = Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length);
      wave = [...wave, Math.min(1, Math.max(0, 1 + Math.log10(loud + 1e-6) / 3.2))].slice(-120);
      draw();
      if (!speaking) listener.push(data);
    };
    source.connect(node);
    $('wave').hidden = false;
    ears = { stop() { stream.getTracks().forEach((t) => t.stop()); source.disconnect(); node.port.onmessage = null; clearTimeout(timer); } };
    stream.getTracks()[0].onended = stopListening;
    $('listen').textContent = 'Stop listening';
    $('listen').classList.add('on');
    idle();
  } catch (error) {
    hear(error.name === 'NotAllowedError' ? 'The browser is not allowed to use the microphone. Allow it in the address bar and try again.' : error.name === 'NotFoundError' ? 'No microphone was found.' : 'The microphone could not be started.', 'problem');
  } finally {
    $('listen').disabled = false;
  }
}
function stopListening() {
  ears?.stop();
  ears = null;
  wave = [];
  $('wave').hidden = true;
  draw();
  $('listen').textContent = 'Listen';
  $('listen').classList.remove('on');
  hear('Not listening.');
}
$('listen').onclick = () => (ears ? stopListening() : startListening());

/* ---------- writing ---------- */

const overhead = () => ($('password').value ? LOCK_BYTES : OPEN_BYTES);
function measure() {
  const size = textBytes($('text').value) + overhead(), left = MAX_BYTES - size;
  $('play').disabled = speaking || left < 0;
  $('code').disabled = size > CODE_BYTES;
  $('room').className = size > CODE_BYTES ? 'problem' : '';
  $('room').textContent = size > CODE_BYTES ? 'Too long, even for a QR code. Split it up.' : left < 0 ? 'Too long for sound. It still fits in a QR code.' : $('text').value ? `About ${Math.ceil(secondsFor(size))} seconds of sound.` : '';
  $('safety').textContent = $('password').value ? 'Only someone with this password can read the message.' : 'Without a password, anyone who receives the message can read it.';
}
$('text').oninput = $('password').oninput = measure;
$('peek').onclick = () => {
  const show = $('password').type === 'password';
  $('password').type = show ? 'text' : 'password';
  $('peek').textContent = show ? 'Hide' : 'Show';
  $('peek').setAttribute('aria-pressed', show);
};

$('write').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('text').value.trim();
  if (!text || speaking) return;
  speaking = true;
  measure();
  $('play').textContent = 'Playing';
  try {
    const locked = !!$('password').value, bytes = await pack(text, $('password').value), context = await sound();
    const samples = toSound(bytes, context.sampleRate), buffer = context.createBuffer(1, samples.length, context.sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
    await new Promise((done) => { source.onended = done; });
    await new Promise((done) => setTimeout(done, 300)); // let the room go quiet before listening again
    add(text, `played, ${locked ? 'locked' : 'not locked'}`, true);
    $('text').value = '';
  } catch {
    hear('The sound could not be played.', 'problem');
  } finally {
    speaking = false;
    $('play').textContent = 'Play as sound';
    measure();
  }
};

/* ---------- QR codes ---------- */

for (const box of [$('codeBox'), $('scanBox')]) box.querySelector('button').onclick = () => box.close();

$('code').onclick = async () => {
  const text = $('text').value.trim();
  if (!text) return $('text').focus();
  const locked = !!$('password').value, code = qrcode(0, 'L');
  code.addData(toCode(await pack(text, $('password').value)), 'Byte');
  code.make();
  const n = code.getModuleCount(), canvas = $('qr'), g = canvas.getContext('2d'), scale = Math.max(4, Math.floor(1000 / (n + 8)));
  canvas.width = canvas.height = (n + 8) * scale;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) g.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
  $('codeBox').showModal();
  $('codeBox').onclose = () => { add(text, `shown as a QR code, ${locked ? 'locked' : 'not locked'}`, true); $('text').value = ''; measure(); };
};

$('scan').onclick = async () => {
  $('scanSays').textContent = 'Point the camera at the code.';
  $('scanBox').showModal();
  let stream, open = true;
  $('scanBox').onclose = () => { open = false; stream?.getTracks().forEach((t) => t.stop()); $('video').srcObject = null; };
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } } });
  } catch (error) {
    $('scanSays').textContent = error.name === 'NotAllowedError' ? 'The browser is not allowed to use the camera.' : 'No camera was found.';
    return;
  }
  if (!open) return stream.getTracks().forEach((t) => t.stop());
  const video = $('video'), canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
  video.srcObject = stream;
  await video.play().catch(() => {});
  const look = () => {
    if (!open) return;
    if (video.videoWidth) {
      const scale = Math.min(1, 900 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = video.videoWidth * scale;
      canvas.height = video.videoHeight * scale;
      g.drawImage(video, 0, 0, canvas.width, canvas.height);
      const found = jsQR(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height), bytes = found?.data && fromCode(found.data);
      if (bytes) {
        $('scanBox').close();
        receive(bytes, 'by QR code');
        return;
      }
      if (found?.data) $('scanSays').textContent = 'That QR code was not made by airwhisper.';
    }
    setTimeout(look, 120);
  };
  look();
};

measure();
draw();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
