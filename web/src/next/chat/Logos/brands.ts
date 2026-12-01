// The brand colour of each connector mark (Sources/Chat/Feed/Connectors.swift:136, ConnectorLogo.brand). These are the owners' own
// colours, not theme colours, so they live here and not in tokens.css. A mark that is black (GitHub, Notion, Apple) is
// not listed: it takes the text colour and stays readable on both grounds.
export const BRAND: Record<string, string> = {
  gitlab: "#FC6D26", posthog: "#F9BD2B", launchdarkly: "#405BFF", chrome: "#4285F4", slack: "#E01E5A", linear: "#5E6AD2",
  git: "#F05032", jira: "#2684FF", atlassian: "#2684FF", figma: "#F24E1E", gmail: "#EA4335", google: "#4285F4",
  supabase: "#3FCF8E", sentry: "#8D5494", playwright: "#2EAD33", xcode: "#147EFB", telegram: "#26A5E4", claude: "#D97757",
  googlecalendar: "#4285F4", googledrive: "#4285F4", googlebigquery: "#669DF6", homeassistant: "#18BCF2",
  turkishairlines: "#C70A0C", appstore: "#0D96F6",
};
