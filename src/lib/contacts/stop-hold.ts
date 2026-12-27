/** Thrown by the dispatcher for an automated send to a buyer who sent a
 *  bare STOP and has not yet said what they meant by it. */
export const STOP_HOLD_BLOCKED_MESSAGE =
  'This contact replied STOP and has not said whether they meant one listing or all messages — automated messages are on hold. Reply from the inbox if you need to reach them.';
