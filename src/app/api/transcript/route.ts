import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { Transcript } from '@/lib/db/models';

interface TactiqCaption {
  start: string;
  dur: string;
  text: string;
}

interface TactiqResponse {
  title: string;
  captions: TactiqCaption[];
}

export async function GET(request: NextRequest) {
  try {
    const url = new URL(request.url);
    const videoId = url.searchParams.get('videoId');
    const start = parseFloat(url.searchParams.get('start') || '0');
    const end = parseFloat(url.searchParams.get('end') || '0');
    
    if (!videoId) {
      return NextResponse.json({ error: 'Video ID is required' }, { status: 400 });
    }

    console.log(`Fetching transcript for video: ${videoId}, time range: ${formatTime(start)}-${formatTime(end)}`);
    
    // Get transcript from Tactiq.io API
    const transcriptText = await fetchRealTranscript(videoId, start, end);
    
    return NextResponse.json({ transcript: transcriptText });
    
  } catch (error) {
    console.error('Error with transcript:', error);
    return NextResponse.json({ 
      error: 'Failed to generate transcript',
      details: (error as Error).message
    }, { status: 500 });
  }
}

// Fetch transcript: MongoDB cache first, then Supadata (if SUPADATA_API_KEY
// is set), then Tactiq.io. Successful fetches are cached in MongoDB so each
// video only uses one Supadata request.
async function fetchRealTranscript(videoId: string, start: number, end: number): Promise<string> {
  const captions = await getCaptions(videoId);
  if (!captions || captions.length === 0) {
    return "Transcript not available";
  }

  if (start > 0 || end > 0) {
    return filterTranscriptByTime(captions, start, end);
  }
  return convertCaptionsToTranscript(captions);
}

async function getCaptions(videoId: string): Promise<TactiqCaption[] | null> {
  try {
    await connectToDatabase();
    const cached = await Transcript.findOne({ videoId }).lean<{ captions: { start: number; dur: number; text: string }[] }>();
    if (cached?.captions?.length) {
      return cached.captions.map((c) => ({ start: String(c.start), dur: String(c.dur), text: c.text }));
    }
  } catch (error) {
    console.error('Transcript cache read failed:', error);
  }

  const sources: [string, (id: string) => Promise<TactiqCaption[]>][] = [];
  if (process.env.SUPADATA_API_KEY) sources.push(['supadata', fetchFromSupadata]);
  sources.push(['tactiq', fetchFromTactiq]);

  for (const [name, fetcher] of sources) {
    try {
      const captions = await fetcher(videoId);
      if (captions.length > 0) {
        console.log(`Fetched transcript for ${videoId} from ${name}`);
        try {
          await Transcript.updateOne(
            { videoId },
            {
              $set: {
                source: name,
                captions: captions.map((c) => ({ start: parseFloat(c.start), dur: parseFloat(c.dur), text: c.text })),
              },
            },
            { upsert: true }
          );
        } catch (error) {
          console.error('Transcript cache write failed:', error);
        }
        return captions;
      }
    } catch (error) {
      console.error(`Error fetching transcript from ${name}:`, error);
    }
  }
  return null;
}

async function fetchFromSupadata(videoId: string): Promise<TactiqCaption[]> {
  const params = new URLSearchParams({
    url: `https://www.youtube.com/watch?v=${videoId}`,
    lang: 'en',
    mode: 'native',
  });
  const response = await fetch(`https://api.supadata.ai/v1/transcript?${params}`, {
    headers: { 'x-api-key': process.env.SUPADATA_API_KEY as string },
  });
  if (!response.ok) {
    throw new Error(`Supadata API error: ${response.status} ${await response.text()}`);
  }
  const data: { content?: { text: string; offset: number; duration: number }[] } = await response.json();
  return (data.content ?? []).map((c) => ({
    start: String(c.offset / 1000),
    dur: String(c.duration / 1000),
    text: c.text,
  }));
}

async function fetchFromTactiq(videoId: string): Promise<TactiqCaption[]> {
  const response = await fetch('https://tactiq-apps-prod.tactiq.io/transcript', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoUrl: `https://www.youtube.com/watch?v=${videoId}`, langCode: 'en' }),
  });
  if (!response.ok) {
    throw new Error(`Tactiq API error: ${response.status} ${response.statusText}`);
  }
  const data: TactiqResponse = await response.json();
  return data.captions ?? [];
}

// Convert captions array to readable transcript
function convertCaptionsToTranscript(captions: TactiqCaption[]): string {
  return captions.map(caption => {
    const startTime = parseFloat(caption.start);
    const formattedTime = formatTimeFromSeconds(startTime);
    return `${formattedTime} ${caption.text}`;
  }).join('\n');
}

// Filter captions by time range and convert to transcript
function filterTranscriptByTime(captions: TactiqCaption[], start: number, end: number): string {
  const filteredCaptions = captions.filter(caption => {
    const startTime = parseFloat(caption.start);
    const endTime = startTime + parseFloat(caption.dur);
    
    // Include caption if it overlaps with the requested time range
    if (start === 0 && end === 0) return true; // No filtering
    if (start === 0) return startTime <= end; // Only end time specified
    if (end === 0) return endTime >= start; // Only start time specified
    return startTime <= end && endTime >= start; // Both start and end specified
  });
  
  if (filteredCaptions.length === 0) {
    return `No transcript content found for time range ${formatTime(start)}-${formatTime(end)}`;
  }
  
  return filteredCaptions.map(caption => {
    const startTime = parseFloat(caption.start);
    const formattedTime = formatTimeFromSeconds(startTime);
    return `${formattedTime} ${caption.text}`;
  }).join('\n');
}

// Format seconds to MM:SS format
function formatTimeFromSeconds(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

// Format time for logging
function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}