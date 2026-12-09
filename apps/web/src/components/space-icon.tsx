import { useState } from "react";
import { avatarSrc } from "@localboard/shared/avatar-proxy";
import { initialOf } from "@localboard/shared/person-name";
import { apiURL } from "../lib/profile";

/** A space's icon (Linear's team icon `ik`): the Jira project's avatar when Jira gives one, else its initial in a 4px-rounded tile,
 *  as the sidebar's space rows and the space card draw it. `size` is the tile's side in px. */
export function SpaceIcon({ name, avatar, size = 16 }: { name: string; avatar?: string | null; size?: number }) {
  // The state belongs to the URL it was reached for, so a new avatar starts loading again.
  const [failed, setFailed] = useState<string | null>(null);
  if (avatar && failed !== avatar)
    return (
      <img
        aria-hidden="true"
        alt=""
        src={apiURL(avatarSrc(avatar) ?? avatar)}
        width={size}
        height={size}
        onError={() => setFailed(avatar)}
        className="shrink-0 rounded-[4px] object-cover"
        style={{ width: size, height: size }}
      />
    );
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-[4px] bg-sel font-semibold text-fg-2"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.5625) }}
    >
      {initialOf(name)}
    </span>
  );
}
