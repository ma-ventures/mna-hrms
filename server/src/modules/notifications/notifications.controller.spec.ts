import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { describe, expect, it } from 'vitest';
import { NotificationsController } from './notifications.controller.js';

/** Every route the app calls. The bell's list (GET /notifications) once went missing by accident. */
const EXPECTED = [
  'GET /',
  'GET celebrations',
  'POST celebrations/:kind/:userId/announce',
  'POST celebrations/:kind/:userId/unannounce',
  'POST celebrations/:kind/:userId/wish',
  'POST celebrations/wishes/:wishId/thank',
  'PATCH read-all',
  'POST app-install-reminder',
  'PATCH :id/read',
];

function routesOf(controller: { prototype: object }): string[] {
  const proto = controller.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor' && Reflect.hasMetadata(PATH_METADATA, proto[name] as object))
    .map((name) => {
      const handler = proto[name] as object;
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod];
      return `${method} ${Reflect.getMetadata(PATH_METADATA, handler) as string}`;
    });
}

describe('NotificationsController routes', () => {
  it('serves the notification list and every other route the app uses', () => {
    expect(routesOf(NotificationsController).sort()).toEqual([...EXPECTED].sort());
  });
});
