// The built-in tool sets of the service: one line per set. The test-only echo set is not here.
import { browserSet } from "./browser";
import { addToolset } from "./registry";

addToolset(browserSet);
