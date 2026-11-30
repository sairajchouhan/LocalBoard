/** Done out of total: an epic's issues (Linear's project) or a milestone's. */
export type Completion = { readonly done: number; readonly total: number };

/** Linear's project and milestone progress (`Nk`, `completionProgress` and `progressText`): the share done, as a ring's value and
 *  a whole percent, out of how many. Nothing to do reads as 0%. */
export function progressOf(count: Completion | undefined) {
  const total = count?.total ?? 0,
    done = count?.done ?? 0;
  return { value: total ? done / total : 0, percent: `${total ? Math.round((100 * done) / total) : 0}%`, total };
}
