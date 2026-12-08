import { NextRequest, NextResponse } from 'next/server';
import { askGeminiAboutYouTubeVideo, getAIClient, tokenLimit } from "@/lib/ai";

export async function POST(request: NextRequest) {
  try {
    const { messages, context, sourceType, contentTitle, videoId, startSeconds, endSeconds } = await request.json();

    if (!messages || !context) {
      return NextResponse.json(
        { error: "Missing required data" },
        { status: 400 }
      );
    }

    // When the transcript couldn't be fetched, let Gemini watch the video
    // itself instead of answering from an error message.
    const latestQuestion = messages[messages.length - 1]?.message || "";
    if (sourceType === 'youtube' && videoId && !hasUsableTranscript(context)) {
      const reply = await askGeminiAboutYouTubeVideo({
        videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
        startSeconds: Number(startSeconds) || 0,
        endSeconds: Number(endSeconds) || 0,
        prompt: `You are an AI assistant helping a student with an educational YouTube video${contentTitle ? ` titled "${contentTitle}"` : ''}. Answer the student's question based on this part of the video. Give a concise and accurate answer. If the video doesn't cover it, say so briefly and give a short general answer.\n\nQuestion: ${latestQuestion}`,
      });
      if (reply) {
        return NextResponse.json({ reply });
      }
    }

    // AI client (Gemini or Azure OpenAI, see src/lib/ai.ts)
    const { client, model: deploymentName } = getAIClient();

    // Create a source description based on type and title
    let sourceDescription = "the provided content";
    if (contentTitle) {
      sourceDescription = sourceType === 'youtube' 
        ? `the YouTube video titled "${contentTitle}"` 
        : `the notes titled "${contentTitle}"`;
    }

    // Create the system message based on source type with conciseness instruction
    const systemMessage = sourceType === 'youtube'
      ? `You are an AI assistant helping with educational content. The following is a transcript from ${sourceDescription}. Answer the user's question based on this transcript content only. Give concise and accurate answers - don't make them unnecessarily long. If the information isn't in the transcript, briefly acknowledge that and suggest what might be relevant.`
      : `You are an AI assistant helping with educational content. The following are notes from ${sourceDescription}. Answer the user's question based on these notes only. Give concise and accurate answers - don't make them unnecessarily long. If the information isn't in the notes, briefly acknowledge that and suggest what might be relevant.`;

    // Get the latest user message
    const userMessage = messages[messages.length - 1]?.message || "";

    console.log("Sending request to Azure OpenAI with:", {
      model: deploymentName,
      systemMessageLength: systemMessage.length,
      contextLength: context.length,
      userMessageLength: userMessage.length
    });

    // Create the message payload with system prompt, context, and user question
    const completion = await client.chat.completions.create({
      model: deploymentName, 
      messages: [
        {
          role: "system",
          content: systemMessage
        },
        {
          role: "user",
          content: `Here's the content:\n\n${context}\n\nPlease answer my question about this content concisely and accurately. Do not make your response unnecessarily long: ${userMessage}`
        }
      ],
      ...tokenLimit(4000),
    });

    // Process the response
    const reply = completion.choices[0].message.content || "Sorry, I couldn't generate a response.";
    
    return NextResponse.json({ reply });
  } catch (error) {
    console.error("Error in chat API:", error);
    return NextResponse.json(
      { error: "Failed to process your request", details: (error as Error).message },
      { status: 500 }
    );
  }
}
// The client sends an error message in place of the transcript when it
// couldn't load one.
function hasUsableTranscript(context: string): boolean {
  const text = (context || "").trim();
  if (text.length < 50) return false;
  return !/^(Failed to load transcript|No transcript available|No transcript content found|Error)/i.test(text);
}
