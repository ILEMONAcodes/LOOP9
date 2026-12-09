import { Suspense } from "react";
import { MessagesView } from "./MessagesView";

// useSearchParams needs a Suspense boundary under cacheComponents.
export default function MessagesPage() {
  return (
    <Suspense>
      <MessagesView />
    </Suspense>
  );
}
