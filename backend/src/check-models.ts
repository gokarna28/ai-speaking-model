import { gemini } from "./services/gemini.js";

function formatSafeError(error: unknown): string {
  if (error instanceof Error) {
    const apiKey = process.env.GEMINI_API_KEY;
    let message = error.message;
    if (apiKey) {
      message = message.split(apiKey).join("[REDACTED]");
    }
    const status =
      "status" in error && typeof error.status === "number"
        ? ` (HTTP ${error.status})`
        : "";
    return `${error.name}${status}: ${message}`;
  }
  return "Unknown error while querying Gemini API.";
}

async function checkModels(): Promise<void> {
  console.log("Checking Gemini API connection and Live-capable models...\n");

  try {
    const models = await gemini.models.list({
      config: { pageSize: 100 },
    });

    let totalCount = 0;
    const liveModels: Array<{
      name: string;
      displayName: string;
      supportedActions: string[];
    }> = [];

    for await (const model of models) {
      totalCount += 1;
      const name = model.name ?? "(unknown)";
      const displayName = model.displayName ?? "(no display name)";
      const actions = model.supportedActions ?? [];

      const supportsBidi = actions.some((action) =>
        action.toLowerCase().includes("bidigeneratecontent")
      );
      const hasLiveInName = name.toLowerCase().includes("live");

      if (supportsBidi || hasLiveInName) {
        liveModels.push({
          name,
          displayName,
          supportedActions: actions,
        });
      }
    }

    console.log(`Connected to Gemini API. Total models returned: ${totalCount}\n`);

    if (liveModels.length === 0) {
      console.log(
        "No models supporting bidiGenerateContent or containing 'live' were found."
      );
      return;
    }

    console.log(`Found ${liveModels.length} Live-capable model(s):\n`);
    for (const model of liveModels) {
      console.log("Model:", model.name);
      console.log("Display name:", model.displayName);
      console.log("Supported actions:", model.supportedActions.join(", ") || "none");
      console.log("-------------------------");
    }
  } catch (error) {
    console.error("Gemini API check failed:", formatSafeError(error));
    process.exitCode = 1;
  }
}

checkModels();
