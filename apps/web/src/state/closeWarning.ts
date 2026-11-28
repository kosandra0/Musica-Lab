/** The words of the warning shown when the app is closed while something is still going on. */
export interface Pending { rendering: boolean; recording: boolean; project: boolean; visual: boolean }
export function closeWarning(p: Pending): { title: string; body: string } {
  const parts: string[] = [];
  if (p.rendering) parts.push('A video is still rendering. Closing now stops it and the video will not be saved.');
  if (p.recording) parts.push('A recording is running. Closing stops it.');
  const where = [p.project ? 'your project (Studio and Sound)' : '', p.visual ? 'your Visualizer and video settings' : ''].filter(Boolean).join(' and ');
  if (where) parts.push(`Changes to ${where} are not saved in a project file. A recovery backup is kept, and Musica-Lab offers to restore it the next time you open it.`);
  return { title: p.rendering ? 'Stop rendering and close?' : 'Close without saving?', body: parts.join(' ') };
}
