import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { THANKS_REPLIES, type ThanksReply } from '../celebrations.service.js';

/** A birthday or work anniversary wish; without a message the standard wish is sent. */
export class CelebrationWishDto {
  @ApiPropertyOptional({ example: 'Happy birthday! Have a great year ahead.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  message?: string;
}

/** Thanking a colleague for their wish: one of the set replies. */
export class CelebrationThanksDto {
  @ApiProperty({ enum: THANKS_REPLIES, example: 'Thank you so much' })
  @IsIn(THANKS_REPLIES as unknown as string[])
  reply: ThanksReply;
}
