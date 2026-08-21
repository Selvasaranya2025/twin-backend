const express = require("express");
const router  = express.Router();
const pool    = require("../db");
const fetch   = require("node-fetch");
require("dotenv").config();

const REDIRECT_BASE = process.env.RAILWAY_URL || "http://localhost:5000";

const getOAuthURL = (platform) => {
  switch (platform) {
    case "facebook":
      return `https://www.facebook.com/v18.0/dialog/oauth?client_id=${process.env.FACEBOOK_APP_ID}&redirect_uri=${REDIRECT_BASE}/auth/callback/facebook&scope=public_profile,pages_manage_posts,pages_read_engagement,pages_show_list&response_type=code&auth_type=rerequest`;
    case "instagram":
      return `https://www.instagram.com/oauth/authorize?client_id=${process.env.INSTAGRAM_CLIENT_ID}&redirect_uri=${REDIRECT_BASE}/auth/callback/instagram&scope=instagram_business_basic&response_type=code`;
    case "youtube":
      return `https://accounts.google.com/o/oauth2/auth?client_id=${process.env.YOUTUBE_CLIENT_ID}&redirect_uri=${REDIRECT_BASE}/auth/callback/youtube&scope=https://www.googleapis.com/auth/youtube&response_type=code&access_type=offline`;
    case "tiktok":
      return `https://www.tiktok.com/auth/authorize/?client_key=${process.env.TIKTOK_CLIENT_KEY}&redirect_uri=${REDIRECT_BASE}/auth/callback/tiktok&scope=user.info.basic&response_type=code`;
    case "vimeo":
      return `https://api.vimeo.com/oauth/authorize?response_type=code&client_id=${process.env.VIMEO_CLIENT_ID}&redirect_uri=${REDIRECT_BASE}/auth/callback/vimeo&scope=public+private+video_files&state=twin`;
    default:
      return null;
  }
};

// GET /auth/instagram/verify
router.get("/instagram/verify", async (req, res) => {
  try {
    const token    = process.env.INSTAGRAM_ACCESS_TOKEN;
    const response = await fetch(
      `https://graph.instagram.com/me?fields=id,name,username&access_token=${token}`
    );
    const data = await response.json();

    if (data.error) {
      return res.status(400).json({ error: data.error.message });
    }

    await pool.query(
      `INSERT INTO connections (user_id, platform)
       VALUES ($1, $2)
       ON CONFLICT (user_id, platform) DO UPDATE
       SET connected_at = CURRENT_TIMESTAMP`,
      [1, "instagram"]
    );

    await pool.query(
      `INSERT INTO oauth_tokens (user_id, platform, access_token)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, platform) DO UPDATE
       SET access_token = $3`,
      [1, "instagram", token]
    );

    console.log("✅ Instagram connected:", data.username);
    res.json({
      success:  true,
      username: data.username,
      message:  "Instagram connected successfully!"
    });

  } catch (err) {
    console.error("Instagram verify error:", err.message);
    res.status(500).json({ error: "Failed to connect Instagram" });
  }
});

// POST /auth/substack/connect — no OAuth exists for Substack, so we verify
// and store the publication's public RSS feed URL instead of a token.
router.post("/substack/connect", async (req, res) => {
  try {
    const { userId, feedUrl } = req.body;

    if (!userId || !feedUrl) {
      return res.status(400).json({ error: "userId and feedUrl are required" });
    }

    // Accept either the publication URL (https://name.substack.com) or the
    // direct feed URL (https://name.substack.com/feed) and normalize it.
    let normalizedUrl = feedUrl.trim().replace(/\/$/, "");
    if (!normalizedUrl.endsWith("/feed")) {
      normalizedUrl = `${normalizedUrl}/feed`;
    }

    console.log("🔄 Verifying Substack feed:", normalizedUrl);

    const feedRes = await fetch(normalizedUrl);
    if (!feedRes.ok) {
      throw new Error(`Substack feed not reachable (status ${feedRes.status})`);
    }

    const xml = await feedRes.text();

    if (!xml.includes("<rss") && !xml.includes("<feed")) {
      throw new Error("That URL did not return a valid RSS feed");
    }

    const titleMatch = xml.match(/<title>(.*?)<\/title>/);
    const publicationName = (titleMatch ? titleMatch[1] : "Substack publication")
      .replace(/^<!\[CDATA\[/, "")
      .replace(/\]\]>$/, "")
      .trim();

    // Save connection
    await pool.query(
      `INSERT INTO connections (user_id, platform)
       VALUES ($1, $2)
       ON CONFLICT (user_id, platform) DO UPDATE
       SET connected_at = CURRENT_TIMESTAMP`,
      [userId, "substack"]
    );

    // No access token exists for Substack — store the verified feed URL
    // in its place so /connections and /multistream can find it later.
    await pool.query(
      `INSERT INTO oauth_tokens (user_id, platform, access_token)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, platform) DO UPDATE
       SET access_token = $3`,
      [userId, "substack", normalizedUrl]
    );

    console.log(`✅ Substack connected: ${publicationName}`);
    res.json({
      success:         true,
      platform:        "substack",
      feedUrl:         normalizedUrl,
      publicationName,
      message:         "Substack connected successfully!"
    });

  } catch (err) {
    console.error("Substack connect error:", err.message);
    res.status(400).json({ error: err.message || "Failed to connect Substack" });
  }
});

// GET /auth/:platform — frontend calls this to get OAuth URL
router.get("/:platform", (req, res) => {
  const { platform } = req.params;
  const url          = getOAuthURL(platform);
  if (!url) return res.status(400).json({ error: "Unknown platform" });
  res.json({ url });
});

// GET /auth/callback/:platform — platform redirects here after login
router.get("/callback/:platform", async (req, res) => {
  const { platform } = req.params;
  const { code }     = req.query;

  if (!code) {
    return res.send(`
      <html><body>
        <script>
          if (window.opener) {
            window.opener.postMessage(
              { type: "OAUTH_ERROR", platform: "${platform}" }, "*"
            );
          }
          window.close();
        </script>
      </body></html>
    `);
  }

  try {
    let accessToken = code;

    // Exchange Facebook code for real access token
    if (platform === "facebook") {
      console.log("🔄 Exchanging Facebook code for real token...");

      const decodedCode = decodeURIComponent(code);

      const fbRes  = await fetch(
        `https://graph.facebook.com/v18.0/oauth/access_token?` +
        `client_id=${process.env.FACEBOOK_APP_ID}` +
        `&client_secret=${process.env.FACEBOOK_APP_SECRET}` +
        `&redirect_uri=${REDIRECT_BASE}/auth/callback/facebook` +
        `&code=${code}`
      );
      const fbData = await fbRes.json();

      console.log("📋 Facebook token response:", JSON.stringify(fbData));

      if (fbData.error) {
        throw new Error(`Facebook token error: ${fbData.error.message}`);
      }

      accessToken = fbData.access_token;
      console.log("✅ Facebook real access token received!");
    }

    // Exchange Instagram code for real access token
    if (platform === "instagram") {
      console.log("🔄 Exchanging Instagram code for real token...");

      const igRes  = await fetch(
        `https://api.instagram.com/oauth/access_token`,
        {
          method:  "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id:     process.env.INSTAGRAM_CLIENT_ID,
            client_secret: process.env.INSTAGRAM_CLIENT_SECRET,
            grant_type:    "authorization_code",
            redirect_uri:  `${REDIRECT_BASE}/auth/callback/instagram`,
            code,
          }),
        }
      );
      const igData = await igRes.json();

      if (igData.error_type) {
        throw new Error(`Instagram token error: ${igData.error_message}`);
      }

      accessToken = igData.access_token;
      console.log("✅ Instagram real access token received!");
    }

    // Exchange YouTube code for real access token
    if (platform === "youtube") {
      console.log("🔄 Exchanging YouTube code for real token...");

      const ytRes  = await fetch(
        `https://oauth2.googleapis.com/token`,
        {
          method:  "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id:     process.env.YOUTUBE_CLIENT_ID,
            client_secret: process.env.YOUTUBE_CLIENT_SECRET,
            redirect_uri:  `${REDIRECT_BASE}/auth/callback/youtube`,
            grant_type:    "authorization_code",
            code,
          }),
        }
      );
      const ytData = await ytRes.json();
      console.log("📋 YouTube token response:", JSON.stringify(ytData));

      if (ytData.error) {
        throw new Error(`YouTube token error: ${ytData.error_description || ytData.error}`);
      }

      accessToken = ytData.access_token;
      console.log("✅ YouTube real access token received!");
    }

    // Exchange Vimeo code for real access token
    if (platform === "vimeo") {
      console.log("🔄 Exchanging Vimeo code for real token...");

      const basicAuth = Buffer.from(
        `${process.env.VIMEO_CLIENT_ID}:${process.env.VIMEO_CLIENT_SECRET}`
      ).toString("base64");

      const vimeoRes  = await fetch(
        `https://api.vimeo.com/oauth/access_token`,
        {
          method:  "POST",
          headers: {
            "Content-Type":  "application/x-www-form-urlencoded",
            "Accept":        "application/vnd.vimeo.*+json;version=3.4",
            "Authorization": `Basic ${basicAuth}`,
          },
          body: new URLSearchParams({
            grant_type:   "authorization_code",
            code,
            redirect_uri: `${REDIRECT_BASE}/auth/callback/vimeo`,
          }),
        }
      );
      const vimeoData = await vimeoRes.json();
      console.log("📋 Vimeo token response:", JSON.stringify(vimeoData));

      if (vimeoData.error) {
        throw new Error(`Vimeo token error: ${vimeoData.error_description || vimeoData.error}`);
      }

      accessToken = vimeoData.access_token;
      console.log("✅ Vimeo real access token received!");
    }

    // Save connection to PostgreSQL
    await pool.query(
      `INSERT INTO connections (user_id, platform)
       VALUES ($1, $2)
       ON CONFLICT (user_id, platform) DO UPDATE
       SET connected_at = CURRENT_TIMESTAMP`,
      [1, platform]
    );

    // Save real access token
    await pool.query(
      `INSERT INTO oauth_tokens (user_id, platform, access_token)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, platform) DO UPDATE
       SET access_token = $3`,
      [1, platform, accessToken]
    );

    console.log(`✅ ${platform} real token saved to database!`);

    const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";

    res.send(`
      <html><body>
        <p>✅ ${platform} connected! Closing...</p>
        <script>
          function sendAndClose() {
            if (window.opener) {
              window.opener.postMessage(
                { type: "OAUTH_SUCCESS", platform: "${platform}" }, "*"
              );
              setTimeout(() => window.close(), 1000);
            } else {
              window.location.href = "${FRONTEND_URL}/success/${platform}";
            }
          }
          sendAndClose();
        </script>
      </body></html>
    `);

  } catch (err) {
    console.error(`❌ Failed to save ${platform}:`, err.message);
    res.send(`
      <html><body>
        <script>
          if (window.opener) {
            window.opener.postMessage(
              { type: "OAUTH_ERROR", platform: "${platform}" }, "*"
            );
          }
          window.close();
        </script>
        <p>Error: ${err.message}</p>
      </body></html>
    `);
  }
});

module.exports = router;