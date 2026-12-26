import asyncio
import subprocess
import sys
from types import SimpleNamespace

import pytest

from app.llm import client
from app.llm.errors import LLMError, LLMNotConfiguredError
from app.llm.models import AssistantOutput

KEY = "sk-or-secret"
MESSAGES = [{"role": "user", "content": "Hi"}]


@pytest.fixture
def litellm(monkeypatch):
    """Fake LiteLLM module whose `acompletion` each test supplies."""
    fake = SimpleNamespace()
    monkeypatch.setenv("OPENROUTER_API_KEY", KEY)
    monkeypatch.setattr(client, "_load_litellm", lambda: fake)
    return fake


async def test_call_settings(litellm):
    seen = {}

    async def acompletion(**kwargs):
        seen.update(kwargs)
        message = SimpleNamespace(content='{"message": "Hi"}')
        return SimpleNamespace(choices=[SimpleNamespace(message=message)])

    litellm.acompletion = acompletion
    assert await client.complete(MESSAGES) == '{"message": "Hi"}'
    assert seen["model"] == "openrouter/openai/gpt-oss-120b"
    assert seen["extra_body"] == {"provider": {"order": ["cerebras"]}}
    assert seen["reasoning_effort"] == "low"
    assert seen["response_format"] is AssistantOutput
    assert seen["messages"] == MESSAGES
    assert seen["timeout"] == client.TIMEOUT_SECONDS


@pytest.mark.parametrize("key", [None, "", "  "])
async def test_missing_key(monkeypatch, key):
    if key is not None:
        monkeypatch.setenv("OPENROUTER_API_KEY", key)
    with pytest.raises(LLMNotConfiguredError):
        await client.complete(MESSAGES)


async def test_provider_error_is_hidden_and_key_kept_out_of_logs(litellm, caplog):
    async def acompletion(**kwargs):
        raise RuntimeError(f"provider said no to {KEY}")

    litellm.acompletion = acompletion
    with pytest.raises(LLMError) as error:
        await client.complete(MESSAGES)
    assert "provider said" not in str(error.value)
    assert "provider said no to ***" in caplog.text
    assert KEY not in caplog.text


async def test_empty_choices(litellm):
    async def acompletion(**kwargs):
        return SimpleNamespace(choices=[])

    litellm.acompletion = acompletion
    with pytest.raises(LLMError):
        await client.complete(MESSAGES)


async def test_timeout_without_blocking_the_event_loop(litellm, monkeypatch):
    async def acompletion(**kwargs):
        await asyncio.sleep(60)

    litellm.acompletion = acompletion
    monkeypatch.setattr(client, "TIMEOUT_SECONDS", 0.05)
    call = asyncio.create_task(client.complete(MESSAGES))
    await asyncio.sleep(0)
    assert not call.done()
    with pytest.raises(LLMError, match="too long"):
        await call


def test_importing_the_chat_route_does_not_import_litellm():
    code = "import sys, app.api.chat; sys.exit('litellm' in sys.modules)"
    assert subprocess.run([sys.executable, "-c", code]).returncode == 0
