import { IsNotEmpty, IsObject } from 'class-validator';

export class SaveInductionLearningStateDto {
  @IsObject()
  @IsNotEmpty()
  state!: Record<string, unknown>;
}
