// The app's entry. Apart from main.js, so that the start check hears an error even when main.js does not parse.
if (process.env.AGENTNET_DESKTOP_START_CHECK) require("./start-check").arm(require("electron").app, process.env.AGENTNET_DESKTOP_START_CHECK);
require("./main");
