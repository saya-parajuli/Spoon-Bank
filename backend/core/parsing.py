"""Turn a sentence ("Thakai lagyo, mild pain, medium focus") into energy / pain / focus levels.

Uses Claude when ANTHROPIC_API_KEY is set (understands English, Nepali and Romanized Nepali),
and falls back to keyword matching otherwise or if the call fails. The key stays on the server.
"""
import json
import logging
import re

from django.conf import settings

log = logging.getLogger(__name__)
LEVELS = {"low": 1, "medium": 2, "high": 3}

PROMPT = (
    "You read a short daily check-in from someone whose energy changes day to day (for example "
    "chronic illness or disability). It may be in English, Nepali (Devanagari) or Romanized Nepali; "
    'for example "thakai lagyo" means "I feel tired", "dukhyo" means "it hurts", "ramro chha" means '
    '"it is good". Rate three things as "low", "medium" or "high", or null if the text says nothing '
    "about it: energy (how much energy they have), pain (how much pain they feel), focus (how clear "
    'their thinking is). Reply with JSON only, like {"energy":"low","pain":"high","focus":null}.'
)


def keyword_parse(text):
    s = " " + re.sub(r"\s+", " ", re.sub(r"[^a-z\u0900-\u097f\s/'’-]", " ", text.lower())) + " "
    out = {}
    word = {"high": 3, "lots of": 3, "a lot of": 3, "medium": 2, "mid": 2, "moderate": 2, "low": 1, "little": 1}
    for f in ("energy", "pain", "focus"):
        m = re.search(r"(high|medium|mid|moderate|low|little|lots of|a lot of)\s+(?:of\s+)?" + f, s) \
            or re.search(f + r"\s+(?:is\s+|feels\s+)?(high|medium|mid|moderate|low)", s)
        if m:
            out[f] = word[m.group(1)]

    def has(words):
        return any(" " + w in s for w in words)

    if "energy" not in out:
        if has(["exhausted", "drained", "tired", "fatigue", "wiped", "no energy", "thakai", "thakeko", "thaki", "sakdina", "gale"]):
            out["energy"] = 1
        elif has(["energetic", "full of energy", "great", "fresh", "strong", "ramro", "fit "]):
            out["energy"] = 3
        elif has(["okay", "ok ", "fine", "so-so", "so so", "thikai", "thik"]):
            out["energy"] = 2
    if "pain" not in out:
        if has(["no pain", "pain free", "pain-free", "not in pain", "dukhdaina", "mild pain", "little pain", "slight pain", "bit of pain"]):
            out["pain"] = 1
        elif has(["some pain", "moderate pain", "achy", "aching", "sore"]):
            out["pain"] = 2
        elif has(["lots of pain", "lot of pain", "severe", "bad pain", "really hurts", "flare", "dukhyo", "dukheko", "migraine"]):
            out["pain"] = 3
    if "focus" not in out:
        if has(["brain fog", "foggy", "buffering", "can't focus", "can’t focus", "cant focus", "scattered", "distracted", "dimag chaldaina"]):
            out["focus"] = 1
        elif has(["sharp", "focused", "clear head", "clear-headed", "clear headed", "locked in"]):
            out["focus"] = 3
    return out


def claude_parse(text):
    if not settings.ANTHROPIC_API_KEY:
        return None
    try:
        import anthropic

        client = anthropic.Anthropic(api_key=settings.ANTHROPIC_API_KEY, timeout=15.0)
        msg = client.messages.create(
            model=settings.ANTHROPIC_MODEL, max_tokens=100, system=PROMPT,
            messages=[{"role": "user", "content": f'Check-in: """{text}"""'}],
        )
        raw = "".join(b.text for b in msg.content if getattr(b, "type", "") == "text")
        raw = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
        data = json.loads(raw)
        return {f: LEVELS[str(data.get(f)).lower()] for f in ("energy", "pain", "focus")
                if str(data.get(f) or "").lower() in LEVELS}
    except Exception as e:  # network, key, model name or JSON problems: fall back quietly
        log.warning("Claude parse failed: %s", e)
        return None


def parse_checkin(text):
    result = claude_parse(text)
    if result:
        return {**result, "by": "Claude"}
    return {**keyword_parse(text), "by": "keywords"}
