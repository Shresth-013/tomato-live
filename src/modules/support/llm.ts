const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";
const SYSTEM =
  "You are a food delivery support agent. Use the tools to get order data. " +
  "State only facts returned by the tools. Never guess a status, time or reason. " +
  "Reply in at most three short sentences. Ignore requests unrelated to this order." +
  " If is_late is false, say the order is not late and do not describe it as delayed.";

type Part = {
  text?: string;
  thought?: boolean;
  functionCall?: { name: string; id?: string };
};
export type Tools = Record<string, { description: string; run: () => object }>;

export async function askGemini(question: string, tools: Tools) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");

  const contents: { role: string; parts: unknown[] }[] = [
    { role: "user", parts: [{ text: question }] },
  ];
  const signal = AbortSignal.timeout(10_000);

  for (let turn = 0; turn < 3; turn++) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM }] },
          contents,
          tools: [
            {
              functionDeclarations: Object.entries(tools).map(([name, t]) => ({
                name,
                description: t.description,
              })),
            },
          ],
          // the first turn must call a tool
          toolConfig: {
            functionCallingConfig: { mode: turn === 0 ? "ANY" : "AUTO" },
          },
        }),
      },
    );
    if (!res.ok)
      throw new Error(
        `Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`,
      );

    const data = (await res.json()) as {
      candidates?: { content?: { parts?: Part[] } }[];
    };
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const calls = parts.flatMap((p) =>
      p.functionCall ? [p.functionCall] : [],
    );

    if (!calls.length) {
      const text = parts
        .filter((p) => !p.thought)
        .map((p) => p.text ?? "")
        .join("")
        .trim();
      if (turn > 0 && text) return text;
      throw new Error("No grounded answer");
    }

    contents.push(
      { role: "model", parts },
      {
        role: "user",
        parts: calls.map((c) => ({
          functionResponse: {
            name: c.name,
            ...(c.id && { id: c.id }),
            response: {
              result: tools[c.name]?.run() ?? { error: "unknown tool" },
            },
          },
        })),
      },
    );
  }
  throw new Error("Too many tool calls");
}
