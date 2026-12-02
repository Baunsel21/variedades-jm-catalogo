export function isVerifiedTerminalExpiredSessionRetry(responseOk, result) {
  return responseOk === true &&
    result?.success === false &&
    result?.code === "WOMPI_TERMINAL_RETRY_REQUIRED" &&
    result?.state === "TERMINAL_VERIFIED" &&
    result?.terminal_retry_required === true &&
    result?.provider_state_changed === false;
}
