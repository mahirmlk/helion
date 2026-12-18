/**
 * The pre-image record a file mutation must establish before it commits.
 *
 * The architecture claims every agent mutation is recoverable. That claim
 * only holds when the previous content is durably recorded *before* the
 * bytes on disk move — so `FileStore` hands the record to the journal first
 * and refuses the mutation when the journal fails. A mutation that cannot
 * be journaled does not happen.
 */
export type FileMutationRecord = {
  /** Project-relative path of the file about to change. */
  path: string;
  /** Content observed before the mutation; `null` when the file does not exist. */
  prevContent: string | null;
  /** Content the mutation will leave on disk; `null` means the target is removed. */
  nextContent: string | null;
};

export interface FileMutationJournal {
  /**
   * Called with the pre-image before the mutation is applied to disk.
   * A rejection vetoes the mutation.
   */
  recordPreImage(record: FileMutationRecord): Promise<void>;
}
