/** Stops a build whose folder still holds files of an older version: they would be published too. */
import { existsSync, readdirSync } from 'node:fs';

const old = readdirSync('dist').filter(
  (file) => !existsSync(`src/${file.replace(/(\.d)?\.[jt]s$/, '.ts')}`),
);
if (old.length) {
  console.error(
    `dist holds files that are no longer in src: ${old.join(', ')}. Delete the folder dist and build again.`,
  );
  process.exitCode = 1;
}
