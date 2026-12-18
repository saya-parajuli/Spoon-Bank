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


NEGATORS = {"not", "no", "never", "hardly", "without", "cannot", "neither", "cant", "dont", "isnt", "wont", "aint"}
FILLERS = {"at", "all", "so", "very", "really", "feeling", "feel", "feels", "felt", "that", "too", "quite",
           "particularly", "exactly", "especially", "even", "actually", "truly", "any", "more", "longer",
           "am", "is", "are", "i", "im", "i'm", "i’m", "it", "its", "it's", "it’s", "be", "been", "a", "bit"}
POST_NEG = {"छैन", "छैनन्", "लागेन", "chaina", "chhaina", "lagena"}  # Nepali "not": comes after the word
CLAUSE_SPLIT = re.compile(r"[,.;:!?\n]|\bbut\b|\band\b|\bthough\b")
SWAPS = (("a great deal of", "a lot of"), ("great deal of", "a lot of"),
         ("great pain", "severe pain"), ("strong pain", "severe pain"))

# What each word says: 1 = low, 2 = medium, 3 = high.
WORDS = {
    "energy": {
        1: ["exhausted", "drained", "tired", "fatigue", "wiped", "no energy", "can't get out of bed",
            "can’t get out of bed", "cant get out of bed", "can't get up", "can’t get up", "cant get up",
            "bedridden", "thakai", "thakeko", "thaki", "sakdina", "gale", "थाक", "थका"],
        3: ["energetic", "full of energy", "great", "fresh", "strong", "ramro", "fit ", "फुर्ती", "राम्रो", "जोसिलो"],
        2: ["okay", "ok ", "fine", "so-so", "so so", "thikai", "thik", "ठीक"],
    },
    "pain": {
        1: ["no pain", "pain free", "pain-free", "not in pain", "dukhdaina", "dukheko chaina", "dukhena",
            "mild pain", "little pain", "slight pain", "bit of pain", "दुख्दैन", "दुखाइ छैन", "दुखेको छैन"],
        2: ["some pain", "moderate pain", "achy", "aching", "sore"],
        3: ["lots of pain", "lot of pain", "severe", "bad pain", "really hurts", "flare", "dukhyo", "dukheko",
            "migraine", "दुख्यो", "दुखेको", "दुखाइ", "पीडा"],
    },
    "focus": {
        1: ["brain fog", "foggy", "buffering", "can't focus", "can’t focus", "cant focus", "scattered",
            "distracted", "dimag chaldaina", "ध्यान दिन सक्दिन", "दिमाग चल्दैन", "ध्यान लाग्दैन"],
        3: ["sharp", "focused", "clear head", "clear-headed", "clear headed", "locked in"],
    },
}
FLIP = {"energy": {1: 2, 2: 1, 3: 1}, "pain": {1: 2, 2: 1, 3: 2}, "focus": {1: 2, 2: 2, 3: 1}}  # level when negated
ORDER = {"energy": (1, 3, 2), "pain": (1, 2, 3), "focus": (1, 3, 2)}  # which level wins if several are found


def _negated(before, after):
    if any(t in POST_NEG for t in after.split()[:2]):
        return True
    for tok in reversed(before.split()[-6:]):
        if tok in FILLERS:
            continue
        return tok in NEGATORS or tok.endswith(("n't", "n’t"))
    return False


def _levels(clauses, words, flip):
    found = set()
    for s in clauses:
        for level, phrases in words.items():
            for w in phrases:
                start = 0
                while True:
                    i = s.find(" " + w, start)
                    if i < 0:
                        break
                    j = i + 1 + len(w)
                    found.add(flip[level] if _negated(s[:i], s[j:]) else level)
                    start = i + 1
    return found


def keyword_parse(text):
    t = text.lower()
    for a, b in SWAPS:
        t = t.replace(a, b)

    def clean(c):
        return " " + re.sub(r"\s+", " ", re.sub(r"[^a-z\u0900-\u097f\s/'’-]", " ", c)).strip() + " "

    s = clean(t)
    clauses = [clean(c) for c in CLAUSE_SPLIT.split(t) if c and c.strip()]
    out = {}
    word = {"high": 3, "lots of": 3, "a lot of": 3, "medium": 2, "mid": 2, "moderate": 2, "low": 1, "little": 1}
    for f in ("energy", "pain", "focus"):
        m = re.search(r"(high|medium|mid|moderate|low|little|lots of|a lot of)\s+(?:of\s+)?" + f, s) \
            or re.search(f + r"\s+(?:is\s+|feels\s+)?(high|medium|mid|moderate|low)", s)
        if m:
            out[f] = word[m.group(1)]
    for f in ("energy", "pain", "focus"):
        if f in out:
            continue
        found = _levels(clauses, WORDS[f], FLIP[f])
        for lvl in ORDER[f]:
            if lvl in found:
                out[f] = lvl
                break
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
