// The main window's open chat tabs, kept while the page is open, so Back and a later chat find them again.
import { shallowRef } from "vue";
import { noTabs, type Tabs } from "./tabs";

export const openTabs = shallowRef<Tabs>(noTabs());
