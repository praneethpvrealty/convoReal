/** Paths a row or a request could carry that are not in `folder` of
 *  `bucket`, named for `it.each`. */
export function foreignStoragePaths(
  bucket: string,
  folder: string
): [name: string, path: string][] {
  const up = folder.split('/');
  const climb = (step: string) => up.map(() => step).join('/');
  return [
    ['in another workspace', `${bucket}/other-account/a.jpg`],
    ['behind ..', `${bucket}/${folder}/${climb('..')}/other-account/a.jpg`],
    [
      'behind %2e',
      `${bucket}/${folder}/${climb('%2e%2e')}/other-account/a.jpg`,
    ],
    [
      'in another bucket behind %2e',
      `${bucket}/${folder}/${climb('%2e%2e')}/%2e%2e/another-bucket/a.jpg`,
    ],
    ['in a folder that only starts alike', `${bucket}/${folder}0/a.jpg`],
    ['with no bucket', `${folder}/a.jpg`],
    ['in another bucket', `another-bucket/${folder}/a.jpg`],
  ];
}
