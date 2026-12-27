import { PROVIDERS } from '../../src/providers/config';
import type { ProviderId } from '../../src/types';

/** A site's logo and name. The files are in public/platform. */
export function Platform({ id, size = 18 }: { id: ProviderId; size?: number }) {
  return (
    <span className="platform">
      <img src={`/platform/${id}.svg`} alt="" width={size} height={size} />
      {PROVIDERS[id].name}
    </span>
  );
}
