globalThis.fetch = async (input, options) => {
  if (input !== "https://api.openai.com/v1/responses") throw new Error("Unexpected provider endpoint");
  const request = JSON.parse(String(options?.body));
  process.send?.({
    request,
    authorization: new Headers(options?.headers).get("authorization"),
  });
  const { task, skills } = JSON.parse(request.input);
  if (task === "Check the rate-limit recovery.") {
    return Response.json({ error: { message: "Private provider diagnostic" } }, { status: 429 });
  }
  const planning = skills.find(({ description }: { description: string }) => description === "Review the plan.");
  const modeling = skills.find(({ description }: { description: string }) => description === "Clarify domain language.");
  return Response.json({
    status: "completed",
    output: [{
      type: "message",
      content: [{
        type: "output_text",
        text: JSON.stringify({
          recommendations: [{
            id: planning.id,
            rationale: "A review can expose gaps in the plan.",
            uncertainty: "The description gives no review criteria.",
          }],
          links: [{
            sourceId: planning.id,
            targetId: modeling.id,
            rationale: "A review can reveal ambiguous terms.",
            uncertainty: "The task may already use settled terminology.",
          }],
        }),
      }],
    }],
  });
};
