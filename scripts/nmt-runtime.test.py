"""Exercise the real stdin runtime without loading model weights."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('dd_nmt_runtime', Path(__file__).resolve().parents[1] / 'engine/nmt/serve.py')
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


class RuntimeTests(unittest.TestCase):
    def run_runtime(self, source, hypothesis, limit=120):
        calls = []

        class Translator:
            def __init__(self, *args, **kwargs):
                pass

            def translate_batch(self, batch, **kwargs):
                calls.append((batch, kwargs))
                return [types.SimpleNamespace(hypotheses=[hypothesis])]

        class SentencePiece:
            def __init__(self, **kwargs):
                pass

            def encode(self, text, out_type):
                return text.split()

            def decode(self, tokens):
                return ' '.join(tokens)

        with tempfile.TemporaryDirectory() as directory:
            model = Path(directory)
            for name in ['model.bin', 'source_vocabulary.json']:
                (model / name).write_text('fixture')
            stream = io.StringIO()
            modules = {'ctranslate2': types.SimpleNamespace(Translator=Translator),
                       'sentencepiece': types.SimpleNamespace(SentencePieceProcessor=SentencePiece)}
            with patch.dict(sys.modules, modules), patch.object(runtime, 'MODEL_DIR', model), \
                 patch.object(runtime, 'CLAUSE_SP_LIMIT', limit), \
                 patch('sys.stdin', io.StringIO(json.dumps({'texts': [source]}) + '\n')), \
                 contextlib.redirect_stdout(stream), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(runtime.main(), 0)
            return json.loads(stream.getvalue()), calls

    def test_placeholder_clause_keeps_sender_and_recipient_in_one_model_input(self):
        response, calls = self.run_runtime('Party ⟦0⟧ shall notify Party ⟦1⟧.',
            ['당사자', '⟦0⟧는', '당사자', '⟦1⟧에게', '통지한다.', '</s>'])
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][0], [['Party', '⟦0⟧', 'shall', 'notify', 'Party', '⟦1⟧.', '</s>']])
        self.assertEqual(response['translations'], ['당사자 ⟦0⟧는 당사자 ⟦1⟧에게 통지한다.'])

    def test_input_is_never_silently_truncated_by_ctranslate2(self):
        response, calls = self.run_runtime('The buyer shall pay.', ['구매자는', '지급한다.', '</s>'])
        self.assertEqual(response['translations'], ['구매자는 지급한다.'])
        self.assertEqual(calls[0][1].get('max_input_length'), 0)
        self.assertIs(calls[0][1].get('return_end_token'), True)

    def test_unsplittable_long_clause_is_rejected_without_model_call(self):
        response, calls = self.run_runtime('one two three four five six', ['부분', '</s>'], limit=4)
        self.assertEqual(response, {'error': 'nmt_input_too_long'})
        self.assertEqual(calls, [])

    def test_safe_semicolon_chunks_keep_every_input_word(self):
        response, calls = self.run_runtime('one two; three four; five six', ['번역', '</s>'], limit=4)
        self.assertEqual(response['translations'], ['번역 번역 번역'])
        self.assertEqual([batch[0][:-1] for batch, _ in calls],
                         [['one', 'two;'], ['three', 'four;'], ['five', 'six']])

    def test_decoder_limit_is_reported_instead_of_returning_a_partial_translation(self):
        response, _ = self.run_runtime('The buyer shall pay.', ['부분', '번역'])
        self.assertEqual(response, {'error': 'nmt_incomplete_output'})

    def test_unknown_tokens_are_reported_instead_of_deleted(self):
        response, _ = self.run_runtime('The buyer shall pay.', ['구매자는', '<unk>', '</s>'])
        self.assertEqual(response, {'error': 'nmt_unknown_token'})


if __name__ == '__main__':
    unittest.main()
