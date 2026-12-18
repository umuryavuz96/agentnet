/** A header helper reads the agent token file when the connection starts. */
export const connectionHeaderHelper = (tokenPath: string): string => `printf '{"Authorization":"Bearer %s"}' "$(cat ${tokenPath})"`;
