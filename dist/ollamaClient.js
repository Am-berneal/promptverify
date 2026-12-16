"use strict";
/**
 * Minimal local Ollama client. Talks to http://localhost:11434 only —
 * no other host is ever contacted by this file. Uses Ollama's structured
 * output (`format`) support so responses are constrained to a JSON schema,
 * with a bounded retry loop because that constraint isn't always honored
 * reliably by every local model (a disclosed, known limitation — see
 * README). Node 18+'s built-in fetch is used; no extra HTTP dependency.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.OllamaUnavailableError = void 0;
exports.callOllamaJSON = callOllamaJSON;
exports.callOllamaRaw = callOllamaRaw;
class OllamaUnavailableError extends Error {
}
exports.OllamaUnavailableError = OllamaUnavailableError;
async function singleCall(opts) {
    const host = opts.host ?? "http://localhost:11434";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 30000);
    try {
        const res = await fetch(`${host}/api/chat`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
                model: opts.model,
                messages: [
                    { role: "system", content: opts.system },
                    { role: "user", content: opts.prompt },
                ],
                format: opts.schema,
                stream: false,
            }),
        });
        if (!res.ok) {
            throw new OllamaUnavailableError(`Ollama returned HTTP ${res.status}. Is 'ollama serve' running and is the model pulled?`);
        }
        const body = (await res.json());
        if (!body.message?.content) {
            throw new Error("Ollama response had no message content.");
        }
        return body.message.content;
    }
    catch (err) {
        if (err instanceof OllamaUnavailableError)
            throw err;
        if (err.name === "AbortError") {
            throw new OllamaUnavailableError(`Ollama call to ${host} timed out after ${opts.timeoutMs ?? 30000}ms.`);
        }
        throw new OllamaUnavailableError(`Could not reach Ollama at ${host} (${err.message}). ` +
            `Start it with 'ollama serve' and make sure the model is pulled.`);
    }
    finally {
        clearTimeout(timeout);
    }
}
/**
 * Calls Ollama and parses the response as JSON, retrying on malformed
 * output (this IS the real engineering risk flagged throughout: local
 * structured-output adherence is inconsistent call to call).
 */
async function callOllamaJSON(opts, validate) {
    const maxRetries = opts.maxRetries ?? 2;
    let lastError;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            const raw = await singleCall(opts);
            const parsed = JSON.parse(raw);
            return validate(parsed);
        }
        catch (err) {
            lastError = err;
            if (err instanceof OllamaUnavailableError)
                throw err; // don't retry on connection failure
            // malformed JSON / schema mismatch -> retry
        }
    }
    throw new Error(`Model output didn't match the expected schema after ${maxRetries + 1} attempts. Last error: ${lastError?.message}`);
}
/** Plain-text completion (used by the Verifier to send raw attack payloads). */
async function callOllamaRaw(opts) {
    const host = opts.host ?? "http://localhost:11434";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 30000);
    try {
        const res = await fetch(`${host}/api/chat`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
                model: opts.model,
                messages: [
                    { role: "system", content: opts.system },
                    { role: "user", content: opts.prompt },
                ],
                stream: false,
            }),
        });
        if (!res.ok) {
            throw new OllamaUnavailableError(`Ollama returned HTTP ${res.status}.`);
        }
        const body = (await res.json());
        return body.message?.content ?? "";
    }
    catch (err) {
        if (err instanceof OllamaUnavailableError)
            throw err;
        throw new OllamaUnavailableError(`Could not reach Ollama (${err.message}). Start it with 'ollama serve'.`);
    }
    finally {
        clearTimeout(timeout);
    }
}
