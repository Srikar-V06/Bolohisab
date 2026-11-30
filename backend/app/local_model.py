"""Optional on-device understanding through a local Ollama model.

The model proposes an intent and copies relevant words from the transcript. BoloHisaab validates
customer names, parses amounts and computes report results from its own ledger.
"""
import json
import logging
import re
import urllib.error
import urllib.request
from collections import Counter
from functools import lru_cache
from os import environ
from unicodedata import normalize

from .number_parser import _CURRENCY_PREFIX, _CURRENCY_SUFFIX, _SCALED_AMOUNT, AmountError, parse_amount_paise
from .parser import _CASH, _PRONOUNS, _SHOP_GAVE, _UPI, Intent, PaymentMethod, ReportIntent, UnresolvedAction

log = logging.getLogger(__name__)
_NUMBER = re.compile(r"\d[\d,]*(?:\.\d+)?")
_OUTGOING_PAYMENT = re.compile(rf"\b{_SHOP_GAVE}")
# Direction guards. A small model confuses who pays whom, so these sentences always ask again:
# a "payment" that has not happened yet, and a "credit" where the shopkeeper is the one who owes.
_NOT_YET = re.compile(
    r"\b(?:will|shall|need|needs|has to|have to|should|must|going to|next|tomorrow|later|promised"
    r"|dega|degi|denge|dene wala|dene wali|karega|karegi)\b|देगा|देगी|देंगे", re.IGNORECASE)
_SHOP_OWES = re.compile(
    r"\b(?:i|we) (?:owe|need to (?:give|pay|return)|have to (?:give|pay|return)|must (?:give|pay)"
    r"|should (?:give|pay)|will (?:give|pay))\b|\bmujhe\b.*\b(?:dena|dene|lautana)\b|मुझे.*(?:देना|देने|लौटाना)"
    r"|\bmain(?:ne)?\b.*\b(?:dunga|dungi|dena hai)\b", re.IGNORECASE)

_DAILY_REPORTS = {ReportIntent.COLLECTIONS, ReportIntent.CREDIT, ReportIntent.TRANSACTION_COUNT}
_TODAY = re.compile(r"\b(?:today|aaj|आज)\b")
_OTHER_REPORT_PERIOD = re.compile(
    r"\b(?:yesterday|tomorrow|tonight|kal|parso|कल|परसों|(?:last|next|past|previous|this) "
    r"(?:day|week|month|quarter|year|morning|afternoon|evening)|(?:pichle|pichhle|pichla|agle) "
    r"(?:hafte|mahine|saal))\b|(?:पिछले|पिछली|बीते|अगले) (?:हफ़्ते|हफ्ते|सप्ताह|महीने|साल)"
)

_SCHEMA = {
    "type": "object",
    "properties": {"actions": {"type": "array", "items": {
        "type": "object",
        "properties": {
            "intent": {"type": "string", "enum": [intent.value for intent in Intent]},
            "customer_words": {"type": ["string", "null"]},
            "amount_words": {"type": ["string", "null"]},
            "method_words": {"type": ["string", "null"]},
        },
        "required": ["intent", "customer_words", "amount_words", "method_words"],
    }}},
    "required": ["actions"],
}

_INSTRUCTIONS = (
    "You read one sentence a shopkeeper spoke to their ledger app, in English, Hindi or Hinglish, "
    "and return its actions as JSON.\n"
    "intent: CREDIT when the customer took goods or money on credit (udhaar) or still has to pay the "
    "shopkeeper, so their dues go up. Examples of CREDIT: 'Ramesh owes me 500', 'Ramesh needs to give me "
    "500', 'Ramesh has to pay 500', 'Ramesh se 500 lene hain', 'Ramesh ko 500 ka saamaan diya'. "
    "PAYMENT only when the customer has already handed money over, so their dues go down. Examples of "
    "PAYMENT: 'Ramesh paid 500', 'Ramesh gave me 500', 'Ramesh ne 500 diye', 'Ramesh ne 500 lautaye'. "
    "Words like need to, has to, should, will or owes mean the money has NOT been paid yet. "
    "BALANCE_QUERY when asking how much a customer owes.\n"
    "customer_words: the customer's name copied exactly as written in the sentence, without words like "
    "ko, ne, ka, bhaiya or ji. Use null if no name is said.\n"
    "amount_words: the amount copied character for character from the sentence, digits or words, "
    "e.g. '450', '1 lakh' or 'साढ़े चार सौ'. Include the full amount, including any scale such as lakh or billion. "
    "Do not add Rs or ₹ and never convert or calculate. Use null for a balance question or if no "
    "amount is said. If two amounts are said for one payment, use the amount actually paid.\n"
    "method_words: 'cash', 'nakad', 'UPI' etc. only if that word is in the sentence, otherwise null.\n"
    "Each customer transaction is one action. Return no actions if the sentence is not a ledger instruction."
)

_REPORT_SCHEMA = {
    "type": "object",
    "properties": {
        "intent": {"enum": [None, *(intent.value for intent in ReportIntent)]},
        "customer_words": {"type": ["string", "null"]},
    },
    "required": ["intent", "customer_words"],
    "additionalProperties": False,
}

_REPORT_INSTRUCTIONS = (
    "Classify one read-only kirana ledger question in English, Hindi or Hinglish. Return JSON, no answer.\n"
    "COLLECTIONS_QUERY: today's total payments received from customers.\n"
    "CREDIT_QUERY: today's total new credit given to customers.\n"
    "TRANSACTION_COUNT_QUERY: today's count of all saved ledger entries.\n"
    "CUSTOMER_BALANCE_QUERY: the current amount one named customer owes the shop. Copy their name into "
    "customer_words exactly as spoken. Include the full name if spoken.\n"
    "TOP_OUTSTANDING_QUERY: which customer currently owes the shop the most.\n"
    "Use null for customer_words except on CUSTOMER_BALANCE_QUERY. Return null for intent and customer_words "
    "if unclear, asking to record a transaction, asking for another date, asking several questions, or asking "
    "for results filtered by an amount, transaction type, payment method or customer. A daily question must "
    "explicitly say today, aaj or आज. Never calculate a total, count or balance."
)


def _fold(text: str) -> str:
    return " ".join(normalize("NFC", text).casefold().split())


class LocalModelAdapter:
    """Proposes actions from a local model. Anything not literally in the transcript is dropped."""

    def __init__(self, model: str, url: str = "http://127.0.0.1:11434", timeout: float = 30) -> None:
        self.model, self.url, self.timeout = model, url.rstrip("/"), timeout

    def _chat(self, transcript: str, schema: dict, instructions: str) -> dict:
        body = json.dumps({
            "model": self.model, "stream": False, "format": schema, "keep_alive": "30m",
            "options": {"temperature": 0, "seed": 7},
            "messages": [{"role": "system", "content": instructions}, {"role": "user", "content": transcript}],
        }).encode()
        request = urllib.request.Request(self.url + "/api/chat", body, {"Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=self.timeout) as response:
            return json.loads(json.load(response)["message"]["content"])

    def _ask(self, transcript: str) -> list[dict]:
        return self._chat(transcript, _SCHEMA, _INSTRUCTIONS)["actions"]

    def interpret_report(self, transcript: str) -> tuple[ReportIntent, str | None] | None:
        """Propose a supported report without access to ledger data."""
        said = _fold(transcript)
        if _OTHER_REPORT_PERIOD.search(said) or _SHOP_OWES.search(said):
            return None
        try:
            proposal = self._chat(transcript, _REPORT_SCHEMA, _REPORT_INSTRUCTIONS)
        except (OSError, ValueError, KeyError, TypeError) as error:
            log.warning("Local report model unavailable, using rules only: %s", error)
            return None
        if not isinstance(proposal, dict) or proposal.keys() != {"intent", "customer_words"}:
            return None
        try:
            intent = ReportIntent(proposal["intent"])
        except (TypeError, ValueError):
            return None
        if intent in _DAILY_REPORTS and (not _TODAY.search(said) or _NUMBER.search(said)):
            return None
        name = proposal["customer_words"]
        if intent != ReportIntent.CUSTOMER_BALANCE:
            return (intent, None) if name is None else None
        if not isinstance(name, str) or not (name := name.strip()):
            return None
        if not re.search(rf"(?<!\w){re.escape(_fold(name))}(?!\w)", said):
            return None
        return intent, name

    def warm(self) -> None:
        """Ask Ollama to load the model now; failure just means rules-only until it is running."""
        request = urllib.request.Request(self.url + "/api/generate", json.dumps(
            {"model": self.model, "keep_alive": "30m"}).encode(), {"Content-Type": "application/json"})
        try:
            urllib.request.urlopen(request, timeout=120).close()
        except OSError as error:
            log.warning("Local model %s not loaded: %s", self.model, error)

    def interpret(self, transcript: str) -> tuple[UnresolvedAction, ...] | None:
        """Model proposals, or None when the model declines, is unsure or is not running."""
        try:
            return _cached_interpretation(self, transcript)
        except _Unavailable:
            return None

    def to_actions(self, transcript: str, proposals: list[dict]) -> tuple[UnresolvedAction, ...] | None:
        said = _fold(transcript)
        actions = []
        proposed_scales: Counter[tuple[str, str]] = Counter()
        for proposal in proposals:
            try:
                intent = Intent(proposal["intent"])
            except (KeyError, TypeError, ValueError):
                return None
            if (intent == Intent.PAYMENT and (_NOT_YET.search(said) or _OUTGOING_PAYMENT.search(said))) or (
                    intent == Intent.CREDIT and _SHOP_OWES.search(said)):
                return None
            name = (proposal.get("customer_words") or "").strip() or None
            amount_text = (proposal.get("amount_words") or "").strip()
            method_text = _fold(proposal.get("method_words") or "")
            # Hallucination guard: the name and amount must be words the shopkeeper said. A currency
            # marker the model adds ("Rs 200" for "200") is not a new fact, so it is ignored here.
            amount_core = _CURRENCY_SUFFIX.sub("", _CURRENCY_PREFIX.sub("", _fold(amount_text))).strip()
            if any(part and _fold(part) not in said for part in (name, amount_core)):
                return None
            if method_text and method_text not in said:
                method_text = ""  # An unsaid payment method is dropped, never recorded.
            amount = None
            if amount_text and intent != Intent.BALANCE_QUERY:
                try:
                    amount = parse_amount_paise(amount_text)
                except AmountError:
                    return None
                proposed_scales.update(_SCALED_AMOUNT.findall(amount_core))
            method = None
            if intent == Intent.PAYMENT and method_text:
                method = (PaymentMethod.CASH if method_text in _CASH
                          else PaymentMethod.UPI if method_text in _UPI else None)
            pronoun = name is not None and name.casefold() in _PRONOUNS
            actions.append(UnresolvedAction(intent, None if pronoun else name, amount, method, pronoun))
        # Reject proposals that dropped a scale word, such as "1" for "1 lakh".
        if Counter(_SCALED_AMOUNT.findall(said)) != proposed_scales:
            return None
        # More numbers said than amounts used means the model picked one ("500 mein se 200"): ask again.
        numbers = set(_NUMBER.findall(said))
        if len(numbers) > sum(action.amount_paise is not None for action in actions):
            return None
        return tuple(actions) or None


# The confirm step re-reads the transcript; caching keeps that second reading identical to the review.
@lru_cache(maxsize=512)
def _cached_interpretation(adapter: LocalModelAdapter, transcript: str) -> tuple[UnresolvedAction, ...] | None:
    try:
        proposals = adapter._ask(transcript)
    except (OSError, urllib.error.URLError, ValueError, KeyError, TypeError) as error:
        log.warning("Local model unavailable, using rules only: %s", error)
        raise _Unavailable() from error
    return adapter.to_actions(transcript, proposals)


class _Unavailable(Exception):
    """Raised so a failed call is not cached; the next request tries the model again."""


def configured_model() -> LocalModelAdapter | None:
    """BOLO_LOCAL_MODEL picks the Ollama model (default qwen2.5:3b); set it empty to turn this off."""
    model = environ.get("BOLO_LOCAL_MODEL", "qwen2.5:3b").strip()
    if not model:
        return None
    return LocalModelAdapter(model, environ.get("OLLAMA_URL", "http://127.0.0.1:11434"))
