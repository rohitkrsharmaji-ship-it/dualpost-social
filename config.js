/* DualPost Social · Web: configuration.
 * APP_ID: your Meta (Facebook) App ID. Leave empty and enter it in Settings instead
 * (Settings wins over this constant). An App ID is public; never put an App SECRET here. */
window.DPS_CONFIG = {
  APP_ID: "991455590408714",
  // Optional: Facebook Login for Business "Configuration ID". When set, login uses it instead of the scope list.
  CONFIG_ID: "29403661762606813",
  GRAPH_VERSION: "v23.0",
  SCOPES: [
    "pages_show_list", "pages_read_engagement", "pages_manage_posts", "business_management",
    "instagram_basic", "instagram_content_publish", "publish_video",
    // needed for the "hashtags in first comment" option on Instagram:
    "instagram_manage_comments"
  ],
  // Supabase: temporary public storage for Instagram media + admin heartbeat.
  // The publishable key is a public client key (safe to ship); access is limited by RLS policies.
  SUPABASE_URL: "https://lvehutpuvdisqppmplkf.supabase.co",
  SUPABASE_KEY: "sb_publishable_YWAYlBdoO6Rb2CPcx5AR-Q_Y4TIFjS5",
  BUCKET: "social-temp",
  APP_NAME: "dualpost-social-web",
  VERSION: "1.0.0"
};
