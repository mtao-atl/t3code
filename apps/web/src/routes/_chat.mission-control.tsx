import { createFileRoute } from "@tanstack/react-router";

import { MissionControlView } from "../components/MissionControlView";

export const Route = createFileRoute("/_chat/mission-control")({
  component: MissionControlView,
});
