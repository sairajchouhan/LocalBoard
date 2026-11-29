import { LoadingState } from "@/client/components/empty-state";
import { Text } from "@/client/components/text";
import { FileBlockLoading } from "./file-block";
import { createElement, useEffect, useSyncExternalStore } from "react";
import type { AdfNode } from "@/shared/document";
import type { Attachment } from "@/shared/attachment-media";
import { mediaContainerStyle, mediaDimensions } from "./media-layout";
import { loadable } from "@/client/lib/loadable";

let loaded: typeof import("./media-renderer").MediaRenderer | undefined;
const listeners = new Set<() => void>();
// Fetched by the idle walk after the editor, so media renders without "Loading attachment…" once it is in.
// Loaded without `React.lazy`: a failed fetch while offline must neither crash a ProseMirror node view's React root
// nor permanently poison a module-level `React.lazy` wrapper once the browser reconnects.
const media = loadable(
  "media-renderer",
  () =>
    import("./media-renderer").then((module) => {
      loaded = module.MediaRenderer;
      for (const listener of listeners) listener();
      return module.MediaRenderer;
    }),
  100,
);
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
const getLoaded = () => loaded;

export type MediaProps = {
  node: AdfNode;
  issueKey?: string;
  attachments?: Attachment[];
  embedded?: boolean;
  onSelect?: () => void;
};
function LoadingMedia({ node, embedded }: MediaProps) {
  if (node.type === "mediaSingle" || node.type === "mediaGroup")
    return (
      <div
        style={embedded ? { display: "flow-root" } : mediaContainerStyle(node)}
        className={node.type === "mediaGroup" ? "media-filmstrip" : undefined}
      >
        {(Array.isArray(node.content) ? node.content : [])
          .filter((n) => n && typeof n === "object")
          .map((child, index) =>
            child.type === "caption" ? (
              <Text as="div" key={index} variant="mini" color="muted" align="center">
                {child.content?.map((n) => n.text ?? "").join("")}
              </Text>
            ) : (
              <LoadingMedia key={index} node={child} />
            ),
          )}
      </div>
    );
  const inline = node.type === "mediaInline",
    Wrapper = inline ? "span" : "div",
    size = mediaDimensions(node);
  return (
    <Wrapper
      data-media-loading
      className={inline ? "inline-flex" : "media-frame my-3"}
      style={!inline && size ? { aspectRatio: `${size.width}/${size.height}` } : undefined}
    >
      {inline ? (
        // LoadingState is a block frame; inline atoms must retain phrasing content.
        <Text role="status" aria-busy variant="mini" color="muted">
          Loading attachment…
        </Text>
      ) : (
        size ? <LoadingState>Loading attachment…</LoadingState> : <FileBlockLoading />
      )}
    </Wrapper>
  );
}
export function MediaView(props: MediaProps) {
  const Component = useSyncExternalStore(subscribe, getLoaded, getLoaded);
  useEffect(() => {
    if (Component) return;
    const load = () => void media.load().catch(() => {});
    load();
    addEventListener("online", load);
    return () => removeEventListener("online", load);
  }, [Component]);
  return Component ? createElement(Component, props) : <LoadingMedia {...props} />;
}
