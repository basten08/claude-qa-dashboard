const { createRouter } = require("../lib/asyncRouter");
const axios = require("axios");
const { CLAUDE_MODEL } = require("../lib/common.js");

const router = createRouter();

// ── Claude API proxy ──────────────────────────────────────
router.post("/api/claude", async (req, res) => {
  const { system, messages, max_tokens = 2000 } = req.body;
  if (!process.env.ANTHROPIC_API_KEY)
    return res.status(500).json({ error: "ANTHROPIC_API_KEY tidak ditemukan" });
  try {
    const response = await axios.post(
      "https://api.anthropic.com/v1/messages",
      { model: CLAUDE_MODEL, max_tokens, system, messages },
      {
        headers: {
          "Content-Type": "application/json",
          "x-api-key": process.env.ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
      }
    );
    res.json(response.data);
  } catch (error) {
    res.status(error.response?.status || 500).json({
      error: error.response?.data?.error?.message || error.message,
    });
  }
});

module.exports = { router };
