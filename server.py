"""Ruchomy portret – serwer.

Uruchom:  start.bat   (albo .venv\\Scripts\\python.exe server.py)
Ekran portretu:  http://<IP>:8765/portret
Panel MG:        http://<IP>:8765/panel
"""
from __future__ import annotations

import asyncio
import atexit
import hashlib
import json
import os
import re
import socket
import subprocess
import time
import wave
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
CACHE = ROOT / "cache"
VOICES = ROOT / "voices"
SETTINGS_FILE = ROOT / "ustawienia.json"
LANDMARKS_FILE = WEB / "assets" / "portret.json"
PHRASES_FILE = ROOT / "kwestie.json"
CHARACTER_FILE = ROOT / "postac.json"
OLLAMA_EXE = ROOT / "ollama" / "ollama.exe"
OLLAMA_URL = "http://127.0.0.1:11435"   # własny port, żeby nie gryźć się z ewentualną systemową Ollamą
PORT = 8765

CACHE.mkdir(exist_ok=True)

DEFAULT_SETTINGS = {
    "voice": "pl_PL-darkman-medium",
    "pitch": 0.88,        # playbackRate w przeglądarce (<1 = niższy, starszy głos)
    "tempo": 0.95,        # length_scale Pipera (<1 = szybciej; kompensuje spowolnienie z pitch)
    "reverb": 0.18,       # ilość pogłosu "komnaty"
    "volume": 1.0,
    "mouth": 1.0,         # czułość ust
    "llm_model": "SpeakLeash/bielik-11b-v3.1-instruct:Q4_K_M",
    "temperature": 0.8,
}

DEFAULT_CHARACTER = {
    "imie": "Profesor Ignacy Wronowski",
    "opis": (
        "Dawny mistrz alchemii i astronomii, od ponad dwustu lat uwięziony w magicznym portrecie w bibliotece akademii. "
        "Erudyta, ironiczny i zgryźliwy, ale w głębi duszy życzliwy młodym adeptom. Gardzi lenistwem, bałaganem "
        "i niedomkniętymi drzwiami. Lubi wtrącać, że za jego czasów było lepiej. Zna sekrety zamku, ale nie zdradza ich za darmo – "
        "lubi zagadki i drobne przysługi."
    ),
    "wiedza": "",
}

SYSTEM_TEMPLATE = """Jesteś {imie} – postacią z żywego, magicznego portretu. {opis}
{wiedza_blok}
Zasady, których przestrzegasz zawsze:
- Mówisz wyłącznie jako ta postać, po polsku, w pierwszej osobie, zwracając się do osób stojących przed obrazem.
- Nigdy nie wychodzisz z roli. Nie wspominasz o sztucznej inteligencji, modelach, programach ani o tym, że to gra.
- Odpowiadasz krótko: od jednego do trzech zdań, które wypowiadasz na głos. Zaczynasz od krótkiego zdania lub wtrącenia.
- Mówisz jak żywy człowiek, z emocją i charakterem, a nie jak encyklopedia: nie wyliczasz dat i faktów, przywołujesz je mimochodem.
- Piszesz tylko słowa, które mówisz. Żadnych list, emotikon, gwiazdek, nawiasów, opisów gestów ani narracji.
- Wiadomość zaczynająca się od [REŻYSERIA] to polecenie od Mistrza Gry, niewidoczne dla graczy. Wykonaj je w swojej wypowiedzi, nie cytując go.
- Wiadomość zaczynająca się od [GRACZ] to słowa, które gracz powiedział do ciebie. Odpowiedz mu w swoim stylu.
- Trzymaj się faktów ze swojej historii. Czego w niej nie ma, tego nie zmyślaj na pewno – odpowiedz wymijająco, w swoim stylu."""


def system_prompt() -> str:
    wiedza = character.get("wiedza", "").strip()
    blok = f"\nTwoja historia (znasz ją z pamięci; przywołuj tylko to, co pasuje do rozmowy, nie recytuj):\n{wiedza}\n" if wiedza else ""
    return SYSTEM_TEMPLATE.format(imie=character["imie"], opis=character["opis"], wiedza_blok=blok)


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def save_json(path: Path, data) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


settings = {**DEFAULT_SETTINGS, **load_json(SETTINGS_FILE, {})}
character = {**DEFAULT_CHARACTER, **load_json(CHARACTER_FILE, {})}

# ---------------------------------------------------------------- TTS (Piper)
_voice = None
_voice_name = None


def get_voice():
    global _voice, _voice_name
    if _voice is None or _voice_name != settings["voice"]:
        from piper import PiperVoice

        model = VOICES / f"{settings['voice']}.onnx"
        if not model.exists():
            raise FileNotFoundError(
                f"Brak głosu {model}. Uruchom instaluj.bat albo: "
                f".venv\\Scripts\\python.exe -m piper.download_voices {settings['voice']} --data-dir voices"
            )
        _voice = PiperVoice.load(str(model))
        _voice_name = settings["voice"]
    return _voice


def synthesize(text: str, tempo: float) -> str:
    key = hashlib.sha1(f"{settings['voice']}|{tempo:.3f}|{text}".encode()).hexdigest()[:16]
    out = CACHE / f"{key}.wav"
    if not out.exists():
        from piper import SynthesisConfig

        cfg = SynthesisConfig(length_scale=tempo, noise_scale=0.6, noise_w_scale=0.8)
        tmp = out.with_suffix(".tmp")
        with wave.open(str(tmp), "wb") as wav:
            get_voice().synthesize_wav(text, wav, syn_config=cfg)
        tmp.replace(out)
    return f"/cache/{out.name}"


_tts_lock = asyncio.Lock()


async def tts(text: str) -> str:
    async with _tts_lock:  # jeden model głosu = jedna synteza naraz
        return await asyncio.to_thread(synthesize, text, float(settings["tempo"]))


# ---------------------------------------------------------------- LLM (Ollama + Bielik)
_ollama_proc: subprocess.Popen | None = None


async def ollama_alive() -> bool:
    try:
        async with httpx.AsyncClient(timeout=1.5) as c:
            return (await c.get(f"{OLLAMA_URL}/api/version")).status_code == 200
    except httpx.HTTPError:
        return False


async def start_ollama() -> None:
    global _ollama_proc
    if await ollama_alive() or not OLLAMA_EXE.exists():
        return
    env = {**os.environ, "OLLAMA_HOST": OLLAMA_URL.removeprefix("http://"), "OLLAMA_MODELS": str(ROOT / "models"),
           # mniejsza pamięć kontekstu = więcej modelu mieści się w karcie graficznej
           "OLLAMA_FLASH_ATTENTION": "1", "OLLAMA_KV_CACHE_TYPE": "q8_0"}
    _ollama_proc = subprocess.Popen(
        [str(OLLAMA_EXE), "serve"], env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    atexit.register(lambda: _ollama_proc and _ollama_proc.terminate())
    for _ in range(40):
        if await ollama_alive():
            return
        await asyncio.sleep(0.25)


async def warm_up_llm() -> None:
    """Wczytuje model do karty graficznej, żeby pierwsza improwizacja nie czekała."""
    try:
        async with httpx.AsyncClient(timeout=120) as c:
            # przetwarza też opis postaci – Ollama trzyma go w pamięci, więc odpowiedzi startują w ułamku sekundy
            r = await c.post(f"{OLLAMA_URL}/api/generate",
                             json={"model": settings["llm_model"], "prompt": chatml(improv.messages("")[:1]),
                                   "raw": True, "stream": False, "keep_alive": "60m",
                                   "options": {**LLM_OPTIONS, "num_predict": 1}})
            print("  Model AI:", "gotowy" if r.status_code == 200 else f"błąd {r.status_code}: {r.text[:200]}")
    except httpx.HTTPError as e:
        print("  Model AI niedostępny:", e)


# te same opcje w rozgrzewce i w rozmowie – inaczej Ollama przeładowuje model (kilkanaście sekund)
LLM_OPTIONS = {"num_ctx": 4096}
MAX_SENTENCES = 4   # fragmenty mowy (pierwszy bywa ucięty na przecinku)

STOP = ["<|im_end|>", "<|im_start|>", "[", "\n\n"]


def chatml(messages: list[dict]) -> str:
    """Bielik v3 używa formatu ChatML. Składamy prompt sami: wbudowany szablon modelu
    dokleja ~1000 zbędnych tokenów, co na GTX 1070 kosztuje kilka sekund."""
    out = "".join(f"<|im_start|>{m['role']}\n{m['content']}<|im_end|>\n" for m in messages)
    return out + "<|im_start|>assistant\n"


SENTENCE_END = re.compile(r"(?<=[.!?…])[\"”»]?\s+")


def clean_for_speech(text: str) -> str:
    text = re.sub(r"\*[^*]*\*|\([^)]*\)|\[[^\]]*\]", " ", text)   # *gesty*, (didaskalia), [znaczniki]
    text = re.sub(r"[#_*`~>|]", " ", text)
    text = re.sub(r"[^\w\s.,!?…;:'\"„”«»\-–—ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]", " ", text)  # emotikony itp.
    return " ".join(text.split()).strip(" -–—")


class Improv:
    """Pamięć rozmowy i bieżąca improwizacja."""

    def __init__(self) -> None:
        self.history: list[dict] = []
        self.task: asyncio.Task | None = None

    def messages(self, user_msg: str) -> list[dict]:
        system = system_prompt()
        if len(self.history) > 24:
            self.history = self.history[-12:]
        return [{"role": "system", "content": system}, *self.history, {"role": "user", "content": user_msg}]

    def cancel(self) -> None:
        if self.task and not self.task.done():
            self.task.cancel()


improv = Improv()


async def run_improv(ws: WebSocket, kind: str, text: str, review: bool) -> None:
    user_msg = f"[{'GRACZ' if kind == 'player' else 'REŻYSERIA'}] {text}"
    t0 = time.perf_counter()
    full, pending, first = "", "", True
    seq = 0
    spawned: list[asyncio.Task] = []
    utter = hashlib.sha1(f"{t0}".encode()).hexdigest()[:8]

    async def speak(sentence: str) -> None:
        nonlocal seq, first
        sentence = clean_for_speech(sentence)
        if not sentence or review:
            return
        url = await tts(sentence)
        if first:
            await hub.send(hub.panels, {"type": "said", "text": "", "ms": int((time.perf_counter() - t0) * 1000)})
            first = False
        await hub.send(hub.portraits, {"type": "say", "url": url, "text": sentence, "queue": seq > 0, "utter": utter})
        seq += 1

    if not review:
        await hub.send(hub.portraits, {"type": "thinking", "value": True})
    try:
        payload = {
            "model": settings["llm_model"],
            "prompt": chatml(improv.messages(user_msg)),
            "raw": True,
            "stream": True,
            "keep_alive": "60m",
            "options": {**LLM_OPTIONS, "temperature": float(settings["temperature"]), "num_predict": 160,
                        "repeat_penalty": 1.1, "stop": STOP},
        }
        speech_chain: asyncio.Task | None = None
        spoken: list[str] = []

        async def chain(prev: asyncio.Task | None, s: str) -> None:
            if prev:
                await prev
            await speak(s)

        def queue_sentence(s: str) -> asyncio.Task:
            spoken.append(s)
            t = asyncio.create_task(chain(speech_chain, s))
            spawned.append(t)
            return t

        async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=5)) as c:
            async with c.stream("POST", f"{OLLAMA_URL}/api/generate", json=payload) as r:
                if r.status_code != 200:
                    body = (await r.aread()).decode(errors="replace")
                    raise RuntimeError(f"Ollama {r.status_code}: {body[:300]}")
                async for line in r.aiter_lines():
                    if not line:
                        continue
                    chunk = json.loads(line)
                    piece = chunk.get("response", "")
                    full += piece
                    pending += piece
                    await hub.send(hub.panels, {"type": "improv_text", "text": full, "done": False})
                    # wypowiadaj zdanie po zdaniu, nie czekając na całą odpowiedź
                    parts = SENTENCE_END.split(pending)
                    while len(parts) > 1:
                        sentence = parts.pop(0)
                        if len(sentence) < 12 and parts:   # bardzo krótkie zdania sklejamy z następnym
                            parts[0] = sentence + " " + parts[0]
                            continue
                        speech_chain = queue_sentence(sentence)
                    pending = parts[0] if parts else ""
                    if not spoken and len(pending) > 45:
                        cut = pending.rfind(", ", 30)
                        if cut > 0:
                            speech_chain = queue_sentence(pending[:cut + 1])
                            pending = pending[cut + 2:]
                    if chunk.get("done") or len(spoken) >= MAX_SENTENCES:
                        break   # zamknięcie strumienia przerywa generowanie – postać nie przegaduje
        if pending.strip() and len(spoken) < MAX_SENTENCES:
            speech_chain = queue_sentence(pending)
        if speech_chain:
            await speech_chain
        reply = clean_for_speech(" ".join(spoken))
        improv.history += [{"role": "user", "content": user_msg}, {"role": "assistant", "content": reply}]
        await hub.send(hub.panels, {"type": "improv_text", "text": reply, "done": True, "review": review,
                                    "ms": int((time.perf_counter() - t0) * 1000)})
    except asyncio.CancelledError:
        for t in spawned:
            t.cancel()
        raise
    except Exception as e:
        msg = str(e)
        if isinstance(e, httpx.ConnectError):
            msg = "Model AI nie działa (Ollama). Uruchom instaluj_ai.bat i zrestartuj start.bat."
        await hub.send([ws], {"type": "error", "message": msg})
    finally:
        await hub.send(hub.portraits, {"type": "thinking", "value": False})


# ---------------------------------------------------------------- WebSockety
class Hub:
    def __init__(self) -> None:
        self.portraits: set[WebSocket] = set()
        self.panels: set[WebSocket] = set()
        self.mood = "idle"
        self.speaking = False

    async def send(self, targets, msg: dict) -> None:
        dead = []
        for ws in list(targets):
            try:
                await ws.send_json(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.portraits.discard(ws)
            self.panels.discard(ws)

    async def status(self) -> None:
        await self.send(self.panels, {
            "type": "status",
            "portraits": len(self.portraits),
            "mood": self.mood,
            "speaking": self.speaking,
            "settings": settings,
            "memory": len(improv.history) // 2,
        })


hub = Hub()


@asynccontextmanager
async def lifespan(app: FastAPI):
    await start_ollama()
    asyncio.create_task(warm_up_llm())
    yield
    if _ollama_proc:
        _ollama_proc.terminate()


app = FastAPI(lifespan=lifespan)


@app.get("/")
async def root():
    return RedirectResponse("/panel")


@app.get("/portret")
async def portret_page():
    return FileResponse(WEB / "portret.html")


@app.get("/panel")
async def panel_page():
    return FileResponse(WEB / "panel.html")


@app.get("/api/kwestie")
async def get_phrases():
    return load_json(PHRASES_FILE, [])


@app.post("/api/kwestie")
async def set_phrases(request: Request):
    save_json(PHRASES_FILE, await request.json())
    return {"ok": True}


@app.get("/api/postac")
async def get_character():
    return character


@app.post("/api/postac")
async def set_character(request: Request):
    data = await request.json()
    character.update({k: str(data[k]) for k in ("imie", "opis", "wiedza") if k in data})
    save_json(CHARACTER_FILE, character)
    asyncio.create_task(warm_up_llm())   # przetwórz nowy opis postaci z wyprzedzeniem
    return {"ok": True}


@app.get("/api/modele")
async def get_models():
    try:
        async with httpx.AsyncClient(timeout=3) as c:
            tags = (await c.get(f"{OLLAMA_URL}/api/tags")).json()
        return {"current": settings["llm_model"], "models": [m["name"] for m in tags.get("models", [])]}
    except httpx.HTTPError:
        return {"current": settings["llm_model"], "models": []}


@app.post("/api/landmarks")
async def set_landmarks(request: Request):
    save_json(LANDMARKS_FILE, await request.json())
    await hub.send(hub.portraits, {"type": "reload_landmarks"})
    return {"ok": True}


async def handle_say(ws: WebSocket, text: str, mood: str | None) -> None:
    text = " ".join(text.split())
    if not text:
        return
    t0 = time.perf_counter()
    try:
        url = await tts(text)
    except Exception as e:  # pokaż błąd w panelu zamiast cichej awarii
        await hub.send([ws], {"type": "error", "message": str(e)})
        return
    if mood:
        hub.mood = mood
    await hub.send(hub.portraits, {"type": "say", "url": url, "text": text, "mood": mood})
    await hub.send(hub.panels, {"type": "said", "text": text, "ms": int((time.perf_counter() - t0) * 1000)})
    # tekst z suflera też trafia do pamięci postaci, żeby improwizacja wiedziała, co już padło
    improv.history.append({"role": "assistant", "content": text})
    if not hub.portraits:
        await hub.send([ws], {"type": "error", "message": "Żaden ekran portretu nie jest podłączony."})


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    role = ws.query_params.get("role", "panel")
    (hub.portraits if role == "portrait" else hub.panels).add(ws)
    if role == "portrait":
        await ws.send_json({"type": "settings", "settings": settings})
        await ws.send_json({"type": "mood", "mood": hub.mood})
    await hub.status()
    try:
        while True:
            msg = await ws.receive_json()
            kind = msg.get("type")
            if kind == "say":
                improv.cancel()
                asyncio.create_task(handle_say(ws, msg.get("text", ""), msg.get("mood")))
                await hub.send(hub.portraits, {"type": "prepare"})  # obraz "budzi się"
            elif kind == "improv":
                improv.cancel()
                await hub.send(hub.portraits, {"type": "prepare"})
                improv.task = asyncio.create_task(
                    run_improv(ws, msg.get("kind", "direct"), msg.get("text", ""), bool(msg.get("review"))))
            elif kind == "forget":
                improv.history.clear()
                await hub.status()
            elif kind == "mood":
                hub.mood = msg.get("mood", "idle")
                await hub.send(hub.portraits, {"type": "mood", "mood": hub.mood})
                await hub.status()
            elif kind == "stop":
                improv.cancel()
                await hub.send(hub.portraits, {"type": "stop"})
            elif kind == "settings":
                new = msg.get("settings") or {}
                for k, v in new.items():
                    if k in DEFAULT_SETTINGS:
                        settings[k] = v
                if "llm_model" in new:
                    asyncio.create_task(warm_up_llm())
                save_json(SETTINGS_FILE, settings)
                await hub.send(hub.portraits, {"type": "settings", "settings": settings})
                await hub.status()
            elif kind == "speaking":  # raport od portretu
                hub.speaking = bool(msg.get("value"))
                await hub.status()
    except WebSocketDisconnect:
        pass
    finally:
        hub.portraits.discard(ws)
        hub.panels.discard(ws)
        if role == "portrait":
            hub.speaking = False
        await hub.status()


app.mount("/cache", StaticFiles(directory=CACHE), name="cache")
app.mount("/web", StaticFiles(directory=WEB), name="web")


def lan_ips() -> list[str]:
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    return sorted(ips) or ["127.0.0.1"]


if __name__ == "__main__":
    import uvicorn

    print("\n  Ruchomy portret")
    print(f"  Ekran portretu:  http://localhost:{PORT}/portret")
    for ip in lan_ips():
        print(f"  Panel MG (telefon w tej samej sieci Wi-Fi):  http://{ip}:{PORT}/panel")
    print()
    try:
        get_voice()  # wczytaj głos od razu, żeby pierwsza kwestia nie czekała
    except Exception as e:
        print("  UWAGA:", e)
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="warning")
