// OpenStreetMap's credit (spec 2026-11-28 §4.3, §5.2): the area is built from its data (ODbL 1.0), so the credit sits
// in a corner the whole time the world is open, linked to the copyright page. It opens in a new tab, so following it
// doesn't end the drive.
import { CREDIT } from '../format';

const COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

export function Credit() {
  return (
    <p className="drive-credit">
      <a href={COPYRIGHT_URL} target="_blank" rel="noreferrer">
        {CREDIT}
      </a>
    </p>
  );
}
