import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient
from auth_test_support import authenticate_existing_shop

from app.database import DEFAULT_SHOP_ID
from app.ledger import CustomerIdentity, LedgerEntryDraft, ledger_session
from app.local_model import LocalModelAdapter
from app.main import create_app
from app.parser import ClarificationRequired, Intent, PaymentMethod, ReportIntent, parse_report, parse_transcript


class StubModel(LocalModelAdapter):
    """Returns fixed proposals instead of calling Ollama, and counts calls."""

    def __init__(self, *proposals: dict, fail: bool = False) -> None:
        super().__init__("stub")
        self.proposals, self.fail, self.calls = list(proposals), fail, 0

    def warm(self) -> None:
        pass

    def _ask(self, transcript: str) -> list[dict]:
        self.calls += 1
        if self.fail:
            raise OSError("connection refused")
        return self.proposals


class StubReportModel(LocalModelAdapter):
    def __init__(self, proposal: dict | None = None, *, fail: bool = False) -> None:
        super().__init__("stub")
        self.proposal, self.fail, self.calls = proposal or {}, fail, 0

    def warm(self) -> None:
        pass

    def _chat(self, transcript: str, schema: dict, instructions: str) -> dict:
        self.calls += 1
        if self.fail:
            raise OSError("connection refused")
        return self.proposal


def act(intent: str, customer: str | None, amount: str | None, method: str | None = None) -> dict:
    return {"intent": intent, "customer_words": customer, "amount_words": amount, "method_words": method}


RAMESH = CustomerIdentity(1, "Ramesh Kumar")
SUNITA = CustomerIdentity(2, "Sunita Devi")
PEOPLE = [RAMESH, SUNITA]


class LocalModelTest(unittest.TestCase):
    def test_rules_win_and_the_model_is_not_called(self) -> None:
        model = StubModel(act("PAYMENT", "Ramesh", "999"))
        with self.assertRaisesRegex(ClarificationRequired, "CUSTOMER_NAME_INCOMPLETE"):
            parse_transcript("Ramesh 450 credit", PEOPLE, fallback=model)
        action, = parse_transcript("Ramesh 450 credit", PEOPLE, fallback=model, customer_choices={1: RAMESH.id})
        self.assertEqual((action.intent, action.amount_paise), (Intent.CREDIT, 45000))
        self.assertEqual(model.calls, 0)

    def test_model_picking_one_of_several_numbers_asks_again(self) -> None:
        with self.assertRaises(ClarificationRequired):
            parse_transcript("Ramesh bhaiya ne kal wale 500 mein se 200 de diye", PEOPLE,
                             fallback=StubModel(act("PAYMENT", "Ramesh bhaiya", "500")))

    def test_unsure_direction_asks_again(self) -> None:
        for text, proposal in (
            ("Sunita will pay 300 next week", act("PAYMENT", "Sunita", "300")),
            ("Ramesh Kumar need to send 500 to me", act("PAYMENT", "Ramesh Kumar", "500")),
            ("I need to give Ramesh 200", act("CREDIT", "Ramesh", "200")),
            ("I gave Ramesh 1 lakh rupees", act("PAYMENT", "Ramesh", "1 lakh")),
            ("mujhe Ramesh ko 200 dene hain", act("CREDIT", "Ramesh", "200")),
        ):
            with self.subTest(text=text), self.assertRaises(ClarificationRequired):
                parse_transcript(text, PEOPLE, fallback=StubModel(proposal))

    def test_model_reads_free_speech_and_the_app_parses_the_amount(self) -> None:
        text = "Ramesh bhaiya ne aaj 200 de diye cash mein"
        action, = parse_transcript(text, PEOPLE, fallback=StubModel(act("PAYMENT", "Ramesh bhaiya", "200", "cash")),
                                   customer_choices={1: RAMESH.id})
        self.assertEqual((action.intent, action.customer, action.amount_paise, action.payment_method),
                         (Intent.PAYMENT, RAMESH, 20000, PaymentMethod.CASH))
        hindi = "रमेश को साढ़े चार सौ का सामान उधार में दे दिया था"
        action, = parse_transcript(hindi, PEOPLE, fallback=StubModel(act("CREDIT", "रमेश", "साढ़े चार सौ")),
                                   customer_choices={1: RAMESH.id})
        self.assertEqual((action.customer, action.amount_paise), (RAMESH, 45000))

    def test_model_must_include_the_complete_scaled_amount(self) -> None:
        for spoken, partial, paise in (("1 lakh", "1", 10_000_000), ("one billion", "one", 100_000_000_000)):
            with self.subTest(spoken=spoken):
                text = f"Ramesh Kumar handed over {spoken} rupees"
                with self.assertRaisesRegex(ClarificationRequired, "MISSING_INTENT"):
                    parse_transcript(text, PEOPLE, fallback=StubModel(act("PAYMENT", "Ramesh Kumar", partial)))
                action, = parse_transcript(text, PEOPLE,
                                           fallback=StubModel(act("PAYMENT", "Ramesh Kumar", spoken)))
                self.assertEqual(action.amount_paise, paise)

    def test_words_the_shopkeeper_did_not_say_are_rejected(self) -> None:
        text = "Ramesh bhaiya ne kal wale paise de diye"
        for proposal in (act("PAYMENT", "Ramesh", "500"),            # amount never said
                         act("PAYMENT", "Mahesh", "200")):           # name never said
            with self.subTest(proposal=proposal), self.assertRaises(ClarificationRequired):
                parse_transcript(text, PEOPLE, fallback=StubModel(proposal))
        # An added currency marker is harmless; an unsaid payment method is dropped, not recorded.
        action, = parse_transcript("Ramesh ne 200 bheje", PEOPLE,
                                   fallback=StubModel(act("PAYMENT", "Ramesh", "Rs 200", "UPI")),
                                   customer_choices={1: RAMESH.id})
        self.assertEqual((action.amount_paise, action.payment_method), (20000, None))

    def test_unclear_amount_and_unknown_customer_still_ask_again(self) -> None:
        with self.assertRaisesRegex(ClarificationRequired, "INVALID_AMOUNT|MISSING_INTENT"):
            parse_transcript("Ramesh ko do teen sau ka maal de do", PEOPLE,
                             fallback=StubModel(act("CREDIT", "Ramesh", "do teen sau")))
        with self.assertRaisesRegex(ClarificationRequired, "CUSTOMER_NOT_FOUND"):
            parse_transcript("Mohan ko 50 ka saamaan diya hai yaar", PEOPLE,
                             fallback=StubModel(act("CREDIT", "Mohan", "50")))

    def test_model_down_falls_back_to_the_rules_answer(self) -> None:
        with self.assertRaisesRegex(ClarificationRequired, "MISSING_INTENT"):
            parse_transcript("Ramesh ka kuch hisaab karna tha", PEOPLE, fallback=StubModel(fail=True))

    def test_review_and_confirm_use_the_same_reading(self) -> None:
        model = StubModel(act("CREDIT", "Sunita", "300"))
        with TemporaryDirectory() as folder, TestClient(create_app(Path(folder) / "db.sqlite3", model)) as client:
            authenticate_existing_shop(client, Path(folder) / "db.sqlite3")
            with ledger_session(Path(folder) / "db.sqlite3", write=True) as ledger:
                customer = ledger.create_customer(DEFAULT_SHOP_ID, "Sunita Devi")
            text = "Sunita didi ka 300 wala maal khate mein chadha do"
            request = {"transcript": text, "interface_language": "en-IN", "customer_choices": {"1": customer.id}}
            preview = client.post("/api/voice/parse", json=request).json()
            self.assertEqual(preview["status"], "REVIEW_REQUIRED")
            saved = client.post("/api/voice/confirm", json={
                **request,
                "batch_id": "3f0e8d36-1f5e-4c55-9d1e-6d0a6f2f6a10",
                "actions": [{"customer_id": a["customer"]["id"], "intent": a["intent"], "amount_paise": a["amount_paise"]}
                            for a in preview["actions"]],
                "previous_balances": {str(b["customer"]["id"]): b["previous_balance_paise"] for b in preview["balances"]},
            })
            self.assertEqual(saved.status_code, 200, saved.text)
            self.assertEqual(model.calls, 1)


class LocalReportModelTest(unittest.TestCase):
    def test_rules_win_without_calling_ollama(self) -> None:
        model = StubReportModel(fail=True)
        self.assertEqual(parse_report("Who owes me the most?", PEOPLE, fallback=model),
                         (ReportIntent.TOP_OUTSTANDING, None))
        with self.assertRaisesRegex(ClarificationRequired, "CUSTOMER_NOT_FOUND"):
            parse_report("How much does Pranav owe me?", PEOPLE, fallback=model)
        self.assertEqual(model.calls, 0)

    def test_customer_phrase_must_be_spoken_and_match_the_ledger(self) -> None:
        transcript = "What does Ramesh Kumar still have left to settle?"
        for name in ("Sunita", "Ram"):
            model = StubReportModel({"intent": "CUSTOMER_BALANCE_QUERY", "customer_words": name})
            with self.subTest(name=name), self.assertRaisesRegex(ClarificationRequired, "MISSING_INTENT"):
                parse_report(transcript, PEOPLE, fallback=model)
        model = StubReportModel({"intent": "CUSTOMER_BALANCE_QUERY", "customer_words": "Ramesh Kumar"})
        self.assertEqual(parse_report(transcript, PEOPLE, fallback=model), (ReportIntent.CUSTOMER_BALANCE, RAMESH))
        with self.assertRaisesRegex(ClarificationRequired, "CUSTOMER_NOT_FOUND"):
            parse_report(transcript, [SUNITA], fallback=model)

    def test_report_declines_unsupported_periods_and_invalid_model_output(self) -> None:
        count = {"intent": "TRANSACTION_COUNT_QUERY", "customer_words": None}
        for text, proposal in (
            ("How many ledger entries did I save yesterday?", count),
            ("How many entries did we log?", count),
            ("How many entries over 500 rupees did we log today?", count),
            ("How many entries did we log today?", {**count, "count": 99}),
            ("How many entries did we log today?", {"intent": "PAYMENT", "customer_words": None}),
            ("How many entries did we log today?", {"intent": None, "customer_words": None}),
        ):
            with self.subTest(text=text, proposal=proposal), self.assertRaisesRegex(ClarificationRequired, "MISSING_INTENT"):
                parse_report(text, PEOPLE, fallback=StubReportModel(proposal))
        with self.assertRaisesRegex(ClarificationRequired, "MISSING_INTENT"):
            parse_report("How many entries did we log today?", PEOPLE, fallback=StubReportModel(fail=True))

    def test_report_api_uses_the_ledger_for_model_recognized_questions(self) -> None:
        model = StubReportModel({"intent": "TRANSACTION_COUNT_QUERY", "customer_words": None})
        with TemporaryDirectory() as folder, TestClient(create_app(Path(folder) / "db.sqlite3", model)) as client:
            path = Path(folder) / "db.sqlite3"
            authenticate_existing_shop(client, path)
            with ledger_session(path, write=True) as ledger:
                customer = ledger.create_customer(DEFAULT_SHOP_ID, "Ramesh Kumar")
                ledger.create_ledger_entry(DEFAULT_SHOP_ID, "sample", LedgerEntryDraft(customer.id, "CREDIT", 500))
            request = {"transcript": "How many entries did we log today?", "language": "en-IN", "store_id": 2}
            self.assertEqual(client.post("/api/voice/query", json=request).status_code, 404)
            self.assertEqual(model.calls, 0)
            response = client.post("/api/voice/query", json={**request, "store_id": DEFAULT_SHOP_ID})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["result"], {"count": 1})
            self.assertEqual(model.calls, 1)
            self.assertEqual(len(client.get(f"/api/customers/{customer.id}/ledger").json()), 1)


if __name__ == "__main__":
    unittest.main()
