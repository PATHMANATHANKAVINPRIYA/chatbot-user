import { Suspense } from "react";
import ChatWindow from "./ChatWindow";

export default function WidgetPage() {
  return (
    <Suspense fallback={null}>
      <ChatWindow />
    </Suspense>
  );
}
