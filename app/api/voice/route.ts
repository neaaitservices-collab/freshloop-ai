import { NextRequest, NextResponse } from 'next/server';
import { handleApiRouteError } from '@/lib/domains/ai/apiError';
import {
  MAX_AUDIO_BYTES,
  transcribeWithWhisper,
  WhisperNotConfiguredError,
  WhisperTranscriptionError,
} from '@/lib/domains/ai/whisper';
import { authErrorResponse } from '@/lib/auth/http';
import { requireSessionUser } from '@/lib/auth/session';
import { assertMutationRateLimit } from '@/lib/security/rateLimit';

const MAX_MULTIPART_OVERHEAD_BYTES = 1024 * 1024;

/**
 * POST /api/voice
 * multipart/form-data: `audio` file → OpenAI Whisper batch transcription.
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await requireSessionUser();
    const limited = assertMutationRateLimit(actor.id, 'voice-transcribe', 24);
    if (limited) return limited;

    const declaredBytes = Number(req.headers.get('content-length') ?? '0');
    if (
      Number.isFinite(declaredBytes) &&
      declaredBytes > MAX_AUDIO_BYTES + MAX_MULTIPART_OVERHEAD_BYTES
    ) {
      return NextResponse.json(
        { success: false, error: 'Audio file exceeds the 24MB upload limit.' },
        { status: 413 }
      );
    }

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Request body must be valid multipart form-data.' },
        { status: 400 }
      );
    }

    const audio = form.get('audio');
    if (!(audio instanceof File) || audio.size === 0) {
      return NextResponse.json(
        { success: false, error: 'Multipart field "audio" is required.' },
        { status: 400 }
      );
    }
    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Audio file exceeds the 24MB upload limit.' },
        { status: 413 }
      );
    }

    const buffer = Buffer.from(await audio.arrayBuffer());
    const { transcript } = await transcribeWithWhisper(
      buffer,
      audio.name || 'voice-note.webm',
      audio.type || 'audio/webm'
    );

    return NextResponse.json({
      success: true,
      transcript,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;

    if (error instanceof WhisperNotConfiguredError) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 503 }
      );
    }
    if (error instanceof WhisperTranscriptionError) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 422 }
      );
    }

    return handleApiRouteError(
      'POST /api/voice',
      error,
      'Failed to transcribe audio. Please try again.'
    );
  }
}
