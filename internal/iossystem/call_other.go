//go:build !ios

package iosystem

import (
	"context"
	"errors"
)

// Call is unavailable outside iOS.
func Call(context.Context, string, any, any) error {
	return errors.ErrUnsupported
}
