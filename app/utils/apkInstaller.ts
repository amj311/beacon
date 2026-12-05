import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/**
 * Result of an APK installation attempt.
 */
export interface ApkInstallResult {
  /** Whether the installation was initiated successfully. */
  success: boolean;
  /** A human-readable message describing the outcome. */
  message: string;
}

/**
 * Options for triggering an APK update.
 */
export interface ApkInstallOptions {
  /** URL to download the APK from. */
  apkUrl: string;
}

export interface InstallPermissionResult {
  /** Whether Android allows this app to request package installations. */
  granted: boolean;
  /** Whether the native plugin opened Android Settings for the user. */
  settingsOpened?: boolean;
}

export interface CapacitorApkInstallerPlugins {
  /**
   * Download and install an APK from the given URL.
   *
   * The plugin will:
   * 1. Download the APK to a temporary file.
   * 2. Use Android's `PackageInstaller` API to trigger the system
   *    installation flow (which may show a confirmation dialog).
   *
   * @param options  Object containing `apkUrl`.
   * @returns  An `ApkInstallResult` with `success`, and a `message`.
   */
  installApk(options: ApkInstallOptions): Promise<ApkInstallResult>;
  /** Open Android's per-app "Install unknown apps" settings and report the resulting permission state. */
  requestInstallPermission(): Promise<InstallPermissionResult>;
  addListener(
    eventName: 'installPermissionResult',
    listenerFunc: (result: InstallPermissionResult) => void,
  ): Promise<PluginListenerHandle>;
}

/**
 * Capacitor APK Installer plugin — registers with Android native code
 * under the name "CapacitorApkInstaller".
 */
export const CapacitorApkInstaller = registerPlugin<CapacitorApkInstallerPlugins>(
  'CapacitorApkInstaller'
);
